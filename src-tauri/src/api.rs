use reqwest::{
    header::{HeaderMap, HeaderName, HeaderValue, CONTENT_TYPE},
    multipart::{Form, Part},
    Client, Method, Url,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::Path,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::oneshot;

const TEXT_LIMIT: usize = 1024 * 1024;
const UPLOAD_LIMIT: usize = 8 * TEXT_LIMIT;
const RESPONSE_LIMIT: usize = 2 * TEXT_LIMIT;

#[derive(Default)]
pub struct Requests(Mutex<HashMap<String, oneshot::Sender<()>>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApiRequest {
    #[serde(default)]
    local_replay: bool,
    method: String,
    url: String,
    headers: Vec<(String, String)>,
    body: Payload,
    directory: Option<String>,
    timeout: u64,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum Payload {
    Empty,
    Json { text: String },
    Text { text: String },
    Form { fields: Vec<(String, String)> },
    Multipart { fields: Vec<Field> },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Field {
    key: String,
    value: String,
    file: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ApiResponse {
    status: u16,
    reason: String,
    elapsed_ms: u128,
    size: usize,
    headers: Vec<(String, String)>,
    body: String,
    binary: bool,
    truncated: bool,
}

fn validate_url(url: &str) -> Result<Url, &'static str> {
    let parsed = Url::parse(url).map_err(|_| "API_URL")?;
    if url.len() > 16384
        || url.chars().any(char::is_control)
        || !matches!(parsed.scheme(), "http" | "https")
        || !parsed.has_host()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("API_URL");
    }
    Ok(parsed)
}

fn request_headers(
    fields: Vec<(String, String)>,
    multipart: bool,
) -> Result<HeaderMap, &'static str> {
    if fields.len() > 100 || fields.iter().map(|(k, v)| k.len() + v.len()).sum::<usize>() > 65536 {
        return Err("API_HEADERS");
    }
    let mut headers = HeaderMap::new();
    for (key, value) in fields {
        let name = HeaderName::from_bytes(key.as_bytes()).map_err(|_| "API_HEADERS")?;
        if matches!(
            name.as_str(),
            "host"
                | "content-length"
                | "transfer-encoding"
                | "connection"
                | "upgrade"
                | "proxy-authorization"
                | "trailer"
                | "te"
                | "accept-encoding"
        ) || (multipart && name == CONTENT_TYPE)
        {
            return Err("API_MANAGED_HEADER");
        }
        let mut value = HeaderValue::from_str(&value).map_err(|_| "API_HEADERS")?;
        value.set_sensitive(true);
        headers.append(name, value);
    }
    Ok(headers)
}

fn multipart(directory: Option<String>, fields: Vec<Field>) -> Result<Form, &'static str> {
    if fields.len() > 100 {
        return Err("API_SIZE");
    }
    let mut form = Form::new();
    let mut left = UPLOAD_LIMIT;
    for field in fields {
        if field.key.is_empty() || field.key.len() > 256 || field.key.chars().any(char::is_control)
        {
            return Err("API_FIELD");
        }
        if field.file {
            let root = directory.as_deref().ok_or("API_FILE")?;
            let (_, path) = crate::files::resolve(root, &field.value).map_err(|_| "API_FILE")?;
            if !path.is_file() {
                return Err("API_FILE");
            }
            let name = path
                .file_name()
                .and_then(|v| v.to_str())
                .ok_or("API_FILE")?
                .to_string();
            if name.chars().any(char::is_control) {
                return Err("API_FILE");
            }
            if path.metadata().map_err(|_| "API_FILE")?.len() > left as u64 {
                return Err("API_SIZE");
            }
            let data = crate::files::read_bytes(&path, left).map_err(|_| "API_FILE")?;
            left -= data.len();
            let part = Part::bytes(data)
                .file_name(name)
                .mime_str("application/octet-stream")
                .map_err(|_| "API_FILE")?;
            form = form.part(field.key, part);
        } else {
            left = left.checked_sub(field.value.len()).ok_or("API_SIZE")?;
            form = form.text(field.key, field.value);
        }
    }
    Ok(form)
}

fn network(error: reqwest::Error) -> &'static str {
    // Avoid leaking query strings or credentials into diagnostics.
    // 避免在诊断信息中泄露查询参数或凭据。
    if error.is_timeout() {
        "API_TIMEOUT"
    } else if error.is_connect() {
        "API_CONNECT"
    } else {
        "API_NETWORK"
    }
}

async fn send(input: ApiRequest) -> Result<ApiResponse, &'static str> {
    let start = Instant::now();
    let url = validate_url(&input.url)?;
    let method = Method::from_bytes(input.method.as_bytes()).map_err(|_| "API_METHOD")?;
    if !matches!(
        method,
        Method::GET
            | Method::HEAD
            | Method::POST
            | Method::PUT
            | Method::PATCH
            | Method::DELETE
            | Method::OPTIONS
    ) || (matches!(method, Method::GET | Method::HEAD) && !matches!(input.body, Payload::Empty))
    {
        return Err("API_METHOD");
    }
    if input.local_replay
        && (!matches!(method, Method::GET | Method::HEAD)
            || !input.headers.is_empty()
            || url.query().is_some()
            || url.fragment().is_some()
            || !matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")))
    {
        return Err("API_REPLAY");
    }
    let headers = request_headers(
        input.headers,
        matches!(input.body, Payload::Multipart { .. }),
    )?;
    let content_type = headers.contains_key(CONTENT_TYPE);
    let mut client = Client::builder();
    if input.local_replay {
        // A local confirmation cannot authorize a system proxy or a DNS destination.
        // 确认本地重放不代表允许使用系统代理或连接外部 DNS 目标。
        client = client.no_proxy().resolve_to_addrs(
            "localhost",
            &[
                std::net::SocketAddr::from((std::net::Ipv4Addr::LOCALHOST, 0)),
                std::net::SocketAddr::from((std::net::Ipv6Addr::LOCALHOST, 0)),
            ],
        );
    }
    let client = client
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .timeout(Duration::from_secs(input.timeout.clamp(1, 120)))
        .build()
        .map_err(network)?;
    let mut request = client.request(method, url).headers(headers);
    match input.body {
        Payload::Empty => {}
        Payload::Text { text } | Payload::Json { text } if text.len() > TEXT_LIMIT => {
            return Err("API_SIZE")
        }
        Payload::Json { text } => {
            serde_json::from_str::<serde::de::IgnoredAny>(&text).map_err(|_| "API_JSON")?;
            if !content_type {
                request = request.header(CONTENT_TYPE, "application/json");
            }
            request = request.body(text);
        }
        Payload::Text { text } => {
            if !content_type {
                request = request.header(CONTENT_TYPE, "text/plain; charset=utf-8");
            }
            request = request.body(text);
        }
        Payload::Form { fields } => {
            if fields.len() > 100
                || fields.iter().map(|(k, v)| k.len() + v.len()).sum::<usize>() > TEXT_LIMIT
            {
                return Err("API_SIZE");
            }
            request = request.form(&fields);
        }
        Payload::Multipart { fields } => {
            let form =
                tauri::async_runtime::spawn_blocking(move || multipart(input.directory, fields))
                    .await
                    .map_err(|_| "API_FILE")??;
            request = request.multipart(form);
        }
    };
    let mut response = request.send().await.map_err(network)?;
    let status = response.status();
    let headers = response
        .headers()
        .iter()
        .map(|(key, value)| {
            (
                key.to_string(),
                String::from_utf8_lossy(value.as_bytes()).into_owned(),
            )
        })
        .collect();
    let mut bytes = Vec::new();
    let mut truncated = false;
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        let length = chunk.len().min(RESPONSE_LIMIT - bytes.len());
        bytes.extend_from_slice(&chunk[..length]);
        if length < chunk.len() {
            truncated = true;
            break;
        }
    }
    let size = bytes.len();
    if truncated {
        if let Err(error) = std::str::from_utf8(&bytes) {
            if error.error_len().is_none() {
                bytes.truncate(error.valid_up_to());
            }
        }
    }
    let (body, binary) = match String::from_utf8(bytes) {
        Ok(s) if !s.contains('\0') => (s, false),
        _ => (String::new(), true),
    };
    Ok(ApiResponse {
        status: status.as_u16(),
        reason: status.canonical_reason().unwrap_or_default().to_owned(),
        elapsed_ms: start.elapsed().as_millis(),
        size,
        headers,
        body,
        truncated,
        binary,
    })
}

impl Requests {
    async fn execute(&self, id: String, input: ApiRequest) -> Result<ApiResponse, &'static str> {
        let (cancel, wait) = oneshot::channel();
        {
            let mut requests = self.0.lock().map_err(|_| "API_BUSY")?;
            if id.is_empty() || id.len() > 128 || requests.contains_key(&id) || requests.len() >= 8
            {
                return Err("API_BUSY");
            }
            requests.insert(id.clone(), cancel);
        }
        let result = tokio::select! {
            biased;
            _=wait=>return Err("API_CANCELLED"),
            result=send(input)=>result,
        };
        self.0.lock().map_err(|_| "API_BUSY")?.remove(&id);
        result
    }

    fn cancel(&self, id: &str) -> Result<(), &'static str> {
        if let Some(cancel) = self.0.lock().map_err(|_| "API_BUSY")?.remove(id) {
            let _ = cancel.send(());
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn api_send(
    state: tauri::State<'_, Requests>,
    id: String,
    request: ApiRequest,
) -> Result<ApiResponse, &'static str> {
    state.execute(id, request).await
}
#[tauri::command]
pub fn api_cancel(state: tauri::State<'_, Requests>, id: String) -> Result<(), &'static str> {
    state.cancel(&id)
}

#[tauri::command]
pub async fn api_select_file(
    window: tauri::WebviewWindow,
    directory: String,
) -> Result<Option<String>, &'static str> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(&directory)
            .canonicalize()
            .map_err(|_| "API_FILE")?;
        let Some(picked) = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_directory(&root)
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = picked
            .into_path()
            .map_err(|_| "API_FILE")?
            .canonicalize()
            .map_err(|_| "API_FILE")?;
        if !path.is_file() {
            return Err("API_FILE");
        }
        let relative = path
            .strip_prefix(root)
            .map_err(|_| "API_FILE")?
            .to_str()
            .ok_or("API_FILE")?;
        Ok(Some(relative.to_string()))
    })
    .await
    .map_err(|_| "API_FILE")?
}

// YAML can fall back to a float when an integer exceeds its parser's native range.
// YAML 中超出解析器整数范围的数字可能退化为浮点数。
fn imprecise_yaml_path(value: &serde_json::Value) -> Option<String> {
    use serde_json::Value;
    match value {
        Value::Number(n) if n.is_f64() && n.as_f64()?.abs() >= 9_007_199_254_740_992.0 => {
            Some(String::new())
        }
        Value::Array(items) => items.iter().enumerate().find_map(|(index, item)| {
            imprecise_yaml_path(item).map(|path| format!("[{index}]{path}"))
        }),
        Value::Object(fields) => fields
            .iter()
            .find_map(|(key, item)| imprecise_yaml_path(item).map(|path| format!(".{key}{path}"))),
        _ => None,
    }
}

#[tauri::command]
pub async fn api_openapi_yaml(text: String) -> Result<String, String> {
    if text.len() > TEXT_LIMIT {
        return Err("API_SIZE".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let value: serde_json::Value = if let Ok(json) = serde_json::from_str(&text) {
            json
        } else {
            // Imported specs are untrusted. Exclude YAML anchors before parsing to bound expansion.
            // 导入的描述文件不可信，解析前排除 YAML 锚点以限制内容膨胀。
            if text.as_bytes().windows(2).any(|pair| {
                matches!(pair[0], b' ' | b'\t' | b'\n' | b'\r' | b'[' | b'{' | b',')
                    && pair[1] == b'&'
            }) || text.starts_with('&')
            {
                return Err("API_SPEC".into());
            }
            let yaml = serde_yaml_ng::from_str(&text).map_err(|_| "API_SPEC")?;
            if let Some(path) = imprecise_yaml_path(&yaml) {
                return Err(format!(
                    "API_SPEC_PRECISION ${}",
                    path.chars().take(256).collect::<String>()
                ));
            }
            yaml
        };
        if !value["paths"].is_object() {
            return Err("API_SPEC".into());
        }
        // Passing a JSON object over IPC converts 64-bit example IDs to floating point numbers.
        // IPC 直接传输 JSON 对象会将示例中的 64 位 ID 转换为浮点数。
        Ok(value.to_string())
    })
    .await
    .map_err(|_| "API_SPEC")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    #[tokio::test]
    async fn openapi_import_parses_json_or_plain_yaml_locally() {
        let spec = api_openapi_yaml("openapi: 3.0.3\npaths:\n  /ping:\n    get: {}\n".into())
            .await
            .unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&spec).unwrap();
        assert!(parsed["paths"]["/ping"]["get"].is_object());
        assert!(api_openapi_yaml(r#"{"swagger":"2.0","paths":{}}"#.into())
            .await
            .is_ok());
        assert!(api_openapi_yaml("paths: &root {}\nref: *root".into())
            .await
            .is_err());
        assert!(api_openapi_yaml("x".repeat(TEXT_LIMIT + 1)).await.is_err());
    }

    #[tokio::test]
    async fn openapi_transports_numeric_examples_without_rounding() {
        for input in [
            r#"{"paths":{"/a":{"example":[9007199254740993,-9007199254740993,"9007199254740993"]}}}"#,
            "paths:\n  /a:\n    example: [9007199254740993, -9007199254740993, '9007199254740993']",
        ] {
            let wire = api_openapi_yaml(input.into()).await.unwrap();
            assert!(wire.contains(r#"[9007199254740993,-9007199254740993,"9007199254740993"]"#));
        }
        let ids = "[9007199254740991,9007199254740992,18446744073709551615,-9223372036854775809]";
        let wire = api_openapi_yaml(format!("paths:\n  /orders:\n    example: {ids}"))
            .await
            .unwrap();
        assert!(wire.contains(ids), "{wire}");
        let huge = "340282366920938463463374607431768211457";
        let error = api_openapi_yaml(format!("paths:\n  /orders:\n    example: [{huge}]"))
            .await
            .unwrap_err();
        assert_eq!(error, "API_SPEC_PRECISION $.paths./orders.example[0]");
        let json = api_openapi_yaml(format!(r#"{{"paths":{{}},"example":{huge}}}"#))
            .await
            .unwrap();
        assert!(json.contains(huge));
    }

    fn request(url: String, body: Payload) -> ApiRequest {
        ApiRequest {
            local_replay: false,
            method: "POST".into(),
            url,
            body,
            timeout: 3,
            directory: None,
            headers: vec![("X-Custom".into(), "Echo".into())],
        }
    }
    async fn fixture(status: &str, body: Vec<u8>) -> (String, tokio::task::JoinHandle<Vec<u8>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/sample", listener.local_addr().unwrap());
        let head=format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nLocation: /other\r\nX-Echo: Hello\r\nConnection: close\r\n\r\n",body.len());
        let job = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut all = Vec::new();
            let mut buf = [0; 2048];
            loop {
                let n = socket.read(&mut buf).await.unwrap();
                if n == 0 {
                    break;
                }
                all.extend_from_slice(&buf[..n]);
                if let Some(start) = all.windows(4).position(|w| w == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&all[..start]).to_lowercase();
                    let length = headers
                        .lines()
                        .find_map(|s| s.strip_prefix("content-length: "))
                        .and_then(|s| s.parse::<usize>().ok())
                        .unwrap_or(0);
                    if all.len() >= start + 4 + length {
                        break;
                    }
                }
            }
            socket.write_all(head.as_bytes()).await.unwrap();
            let _ = socket.write_all(&body).await;
            all
        });
        (url, job)
    }

    #[tokio::test]
    async fn local_replay_is_a_single_loopback_read_without_custom_headers() {
        let (url, job) = fixture("302 Found", vec![]).await;
        let get = |target: String| {
            let mut input = request(target, Payload::Empty);
            input.local_replay = true;
            input.headers.clear();
            input.method = "GET".into();
            input
        };
        let mut post = get(url.clone());
        post.method = "POST".into();
        let mut auth = get(url.clone());
        auth.headers
            .push(("Authorization".into(), "Bearer qa".into()));
        for invalid in [
            post,
            auth,
            get(format!("{url}?order=42")),
            get("https://localhost.invalid/orders".into()),
            get("http://192.0.2.4/".into()),
        ] {
            assert!(matches!(send(invalid).await, Err("API_REPLAY")));
        }
        let response = send(get(url.replace("127.0.0.1", "localhost")))
            .await
            .unwrap();
        assert_eq!(response.status, 302);
        let bytes = job.await.unwrap();
        assert!(bytes.starts_with(b"GET /sample HTTP/1.1"));
    }
    #[tokio::test]
    async fn body_headers_status_and_redirect_are_observable() {
        let (url, job) = fixture("422 Unprocessable Entity", br#"{"error":1}"#.to_vec()).await;
        let result = send(request(
            format!("{url}?id=1"),
            Payload::Json {
                text: r#"{"amount":9007199254740993}"#.into(),
            },
        ))
        .await
        .unwrap();
        assert_eq!(result.status, 422);
        assert_eq!(result.body, r#"{"error":1}"#);
        assert!(result.headers.contains(&("x-echo".into(), "Hello".into())));
        let wire = String::from_utf8(job.await.unwrap()).unwrap();
        assert!(wire.starts_with("POST /sample?id=1 HTTP/1.1"));
        assert!(wire.contains("content-type: application/json"));
        assert!(wire.contains("x-custom: Echo"));
        assert!(wire.ends_with(r#"{"amount":9007199254740993}"#));
        let (url, job) = fixture("302 Found", vec![]).await;
        let input = request(
            url,
            Payload::Form {
                fields: vec![("key".into(), "a & b".into()), ("key".into(), "2".into())],
            },
        );
        assert_eq!(send(input).await.unwrap().status, 302);
        assert!(job.await.unwrap().ends_with(b"key=a+%26+b&key=2"));
    }

    #[tokio::test]
    async fn project_file_upload_is_bounded_and_stays_inside_the_root() {
        let root = tempfile::tempdir().unwrap();
        let directory = root.path().to_str().unwrap().to_string();
        std::fs::write(root.path().join("example.txt"), "sample-upload").unwrap();
        let field = |path: &str| Field {
            key: "upload".into(),
            file: true,
            value: path.into(),
        };
        assert!(multipart(Some(directory.clone()), vec![field("../example.txt")]).is_err());
        assert!(multipart(Some(directory.clone()), vec![field(&directory)]).is_err());
        let (url, job) = fixture("200 OK", vec![0, 42, 3]).await;
        let mut input = request(
            url,
            Payload::Multipart {
                fields: vec![field("example.txt")],
            },
        );
        input.directory = Some(directory);
        let result = send(input).await.unwrap();
        assert!(result.binary);
        let wire = String::from_utf8(job.await.unwrap()).unwrap();
        assert!(wire.contains("multipart/form-data; boundary="));
        assert!(wire.contains("name=\"upload\"; filename=\"example.txt\""));
        assert!(wire.contains("sample-upload"));
    }

    #[tokio::test]
    async fn bad_requests_are_rejected_and_long_responses_are_capped() {
        for invalid in [
            "file:///sample",
            "invalid",
            "ftp://host",
            "http://name:password@localhost",
        ] {
            assert!(validate_url(invalid).is_err());
        }
        for (key, value) in [
            ("Content-Length", "12"),
            ("X-Foo", "a\r\nb"),
            ("Bad Key", "a"),
        ] {
            assert!(request_headers(vec![(key.into(), value.into())], false).is_err());
        }
        let (url, job) = fixture("200 OK", vec![b'a'; RESPONSE_LIMIT + 5]).await;
        let result = send(request(url, Payload::Empty)).await.unwrap();
        assert!(result.truncated);
        assert_eq!(result.body.len(), RESPONSE_LIMIT);
        job.await.unwrap();
    }

    #[tokio::test]
    async fn cancel_stops_only_the_matching_request() {
        let state = Requests::default();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let input = request(
            format!("http://{}", listener.local_addr().unwrap()),
            Payload::Empty,
        );
        let (result, ()) = tokio::join!(state.execute("id".into(), input), async {
            let (_connection, _) = listener.accept().await.unwrap();
            state.cancel("different").unwrap();
            assert_eq!(state.0.lock().unwrap().len(), 1);
            state.cancel("id").unwrap();
        });
        assert_eq!(result.unwrap_err(), "API_CANCELLED");
        assert!(state.0.lock().unwrap().is_empty());
    }
}
