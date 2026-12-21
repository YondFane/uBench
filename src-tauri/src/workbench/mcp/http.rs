use super::{response, Incoming, Result, Ticket, Transport, BAD, LIMIT, OVERSIZED, TIMEOUT};
use reqwest::{
    header::{HeaderValue, ACCEPT, CONTENT_TYPE},
    Client, Method, RequestBuilder, StatusCode, Url,
};
use serde_json::{json, Value};
use std::{
    net::{Ipv4Addr, Ipv6Addr, SocketAddr},
    time::{Duration, Instant},
};

const ADDRESS: &str =
    "请输入本机 HTTP 服务地址，使用 localhost、127.0.0.1 或 [::1]，不含凭据、查询或片段。";
const SESSION: &str = "mcp-session-id";
const PROTOCOL: &str = "mcp-protocol-version";
const NETWORK: &str = "无法连接本机 MCP 服务。请检查地址、端口和服务状态。";
const STATUS: &str = "本机 MCP 服务未接受请求。请检查是否支持 Streamable HTTP 且无需认证。";

fn target(endpoint: &str) -> Result<Url> {
    if endpoint.len() > 2048 || !endpoint.is_ascii() {
        return Err(ADDRESS.into());
    }
    let raw = endpoint.strip_prefix("http://").ok_or(ADDRESS)?;
    let (authority, path) = raw.split_once('/').unwrap_or((raw, ""));
    let host = ["localhost", "127.0.0.1", "[::1]"]
        .into_iter()
        .find(|s| authority.starts_with(s))
        .ok_or(ADDRESS)?;
    let suffix = &authority[host.len()..];
    if !suffix.is_empty() {
        let port = suffix.strip_prefix(':').ok_or(ADDRESS)?;
        if !port.bytes().all(|c| c.is_ascii_digit())
            || port.starts_with('0')
            || port.parse::<u16>().is_err()
        {
            return Err(ADDRESS.into());
        }
    }
    if path.split('/').any(|part| matches!(part, "." | ".."))
        || !path
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-./~".contains(&c))
    {
        return Err(ADDRESS.into());
    }
    let url = Url::parse(endpoint).map_err(|_| ADDRESS)?;
    if url.host_str() != Some(host) {
        return Err(ADDRESS.into());
    }
    Ok(url)
}

pub(super) struct Http<'a> {
    ticket: &'a Ticket,
    url: Url,
    client: Client,
    session: Option<HeaderValue>,
    protocol: Option<String>,
    deadline: Instant,
    received: usize,
}

impl<'a> Http<'a> {
    pub(super) fn new(ticket: &'a Ticket, endpoint: &str) -> Result<Self> {
        let url = target(endpoint)?;
        // Never forward the local authorization to a redirect, proxy, or DNS destination.
        // 避免通过重定向、代理或外部 DNS 将本机授权发送到其他地址。
        let client = Client::builder()
            .no_proxy()
            .resolve_to_addrs(
                "localhost",
                &[
                    SocketAddr::from((Ipv4Addr::LOCALHOST, 0)),
                    SocketAddr::from((Ipv6Addr::LOCALHOST, 0)),
                ],
            )
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .connect_timeout(Duration::from_secs(4))
            .build()
            .map_err(|_| NETWORK)?;
        Ok(Self {
            ticket,
            url,
            client,
            session: None,
            protocol: None,
            deadline: Instant::now() + Duration::from_secs(45),
            received: 0,
        })
    }

    fn headers(&self, method: Method) -> RequestBuilder {
        let mut request = self
            .client
            .request(method, self.url.clone())
            .header(ACCEPT, "application/json, text/event-stream");
        if let Some(session) = &self.session {
            request = request.header(SESSION, session);
        }
        if let Some(protocol) = &self.protocol {
            request = request.header(PROTOCOL, protocol);
        }
        request
    }

    pub(super) fn close(&self) {
        if self.session.is_some() && self.protocol.is_some() {
            // Session termination is optional. A failed DELETE must not cause a tool call retry.
            // 服务可不支持结束会话。清理失败时不能重试工具调用。
            let request = self
                .headers(Method::DELETE)
                .timeout(Duration::from_millis(500));
            let _ = tauri::async_runtime::block_on(async { request.send().await });
        }
    }

    async fn post(&self, message: &Value) -> Result<reqwest::Response> {
        if self.ticket.cancelled() {
            return Err("已取消任务。".into());
        }
        let response = self
            .headers(Method::POST)
            .json(message)
            .send()
            .await
            .map_err(|_| NETWORK)?;
        if !response.status().is_success() {
            return Err(STATUS.into());
        }
        Ok(response)
    }

    async fn notify(&self, message: Value) -> Result<()> {
        let response = self.post(&message).await?;
        if !matches!(
            response.status(),
            StatusCode::ACCEPTED | StatusCode::NO_CONTENT
        ) {
            return Err(STATUS.into());
        }
        Ok(())
    }

    async fn receive(&mut self, id: u32, message: Value) -> Result<Value> {
        let mut reply = self.post(&message).await?;
        if let Some(header) = reply.headers().get(SESSION) {
            if reply.headers().get_all(SESSION).iter().count() != 1
                || header.is_empty()
                || header.len() > 256
                || !header.as_bytes().iter().all(u8::is_ascii_graphic)
            {
                return Err(BAD.into());
            }
            if self.protocol.is_none() {
                let mut session = header.clone();
                session.set_sensitive(true);
                self.session = Some(session);
            } else if self.session.as_ref() != Some(header) {
                return Err(BAD.into());
            }
        }
        let content = reply
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|s| s.to_str().ok())
            .unwrap_or_default()
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        let stream = match content.as_str() {
            "text/event-stream" => true,
            "application/json" => false,
            _ => return Err(STATUS.into()),
        };
        let mut json = Vec::new();
        let mut events = Events::default();
        while let Some(chunk) = reply.chunk().await.map_err(|_| NETWORK)? {
            self.received += chunk.len();
            if self.received > 2 * LIMIT {
                return Err(OVERSIZED.into());
            }
            if !stream {
                json.extend_from_slice(&chunk);
                continue;
            }
            for c in chunk {
                if let Some(message) = events.feed(c)? {
                    match response(message, id)? {
                        Incoming::Reply(result) => return Ok(result),
                        Incoming::Request(message) => self.notify(message).await?,
                        Incoming::Notification => (),
                    }
                }
            }
        }
        if !stream {
            if let Incoming::Reply(result) =
                response(serde_json::from_slice(&json).map_err(|_| BAD)?, id)?
            {
                return Ok(result);
            }
        }
        Err(BAD.into())
    }
}

fn wait<T>(
    ticket: &Ticket,
    deadline: Instant,
    future: impl std::future::Future<Output = Result<T>>,
) -> Result<T> {
    if ticket.cancelled() {
        return Err("已取消任务。".into());
    }
    let remaining = deadline
        .checked_duration_since(Instant::now())
        .ok_or(TIMEOUT)?;
    tauri::async_runtime::block_on(async {
        tokio::select! {
            value=tokio::time::timeout(remaining,future)=>value.map_err(|_|TIMEOUT)?,
            _=async {while !ticket.cancelled(){tokio::time::sleep(Duration::from_millis(80)).await;}}=>Err("已取消任务。".into())
        }
    })
}

impl Transport for Http<'_> {
    fn initialized(&mut self, version: &str) -> Result<()> {
        if version == "2024-11-05" {
            return Err(STATUS.into());
        }
        self.protocol = Some(version.into());
        wait(
            self.ticket,
            self.deadline,
            self.notify(json!({"jsonrpc":"2.0","method":"notifications/initialized"})),
        )
    }
    fn request(&mut self, id: u32, method: &str, params: Value) -> Result<Value> {
        let message = json!({"jsonrpc":"2.0","id":id,"method":method,"params":params});
        wait(self.ticket, self.deadline, self.receive(id, message))
    }
}

#[derive(Default)]
struct Events {
    line: Vec<u8>,
    data: Vec<u8>,
    cr: bool,
}

impl Events {
    fn feed(&mut self, c: u8) -> Result<Option<Value>> {
        // A CRLF pair is one delimiter even across chunks. Events may span several data lines.
        // 跨分块的 CRLF 只算一个分隔符，一条事件可以包含多行数据。
        let skip = self.cr && c == b'\n';
        self.cr = c == b'\r';
        if skip {
            return Ok(None);
        }
        if c != b'\r' && c != b'\n' {
            self.line.push(c);
            return Ok(None);
        }
        if self.line.is_empty() && !self.data.is_empty() {
            let event = serde_json::from_slice(&self.data).map_err(|_| BAD)?;
            self.data.clear();
            return Ok(Some(event));
        }
        if let Some(data) = self.line.strip_prefix(b"data:") {
            let data = data.strip_prefix(b" ").unwrap_or(data);
            if !self.data.is_empty() {
                self.data.push(b'\n');
            }
            self.data.extend_from_slice(data);
        }
        self.line.clear();
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workbench::{jobs::Jobs, mcp::Server};
    #[test]
    fn pins_loopback_and_rejects_ambiguous_urls_and_programs() {
        for good in [
            "http://localhost",
            "http://127.0.0.1:3000/mcp",
            "http://[::1]:60000/test_mcp/v1",
        ] {
            assert!(target(good).is_ok(), "{good}");
            assert!(serde_json::from_value::<Server>(json!({"endpoint":good})).is_ok());
            assert!(serde_json::from_value::<Server>(
                json!({"endpoint":good,"program":"/bin/false","arguments":[]})
            )
            .is_err());
        }
        for bad in [
            "https://localhost",
            "http://127.0.0.1@evil.invalid",
            "http://user:pass@[::1]/mcp",
            "http://127.1",
            "http://127.0.0.1.example:8080",
            "http://localhost/mcp?access_token=secret",
            "http://localhost/#token",
            "http://127.0.0.1:65536/mcp",
            "http://localhost:0",
            "http://localhost:0008",
            "http://localhost:8080\\@evil.invalid/",
            "http://localhost/..",
            "http://localhost/path/../mcp",
            "http://localhost/%2F",
            "http://localhost/mcp\n",
            "http://[::1]:-1",
            "http://[::1].invalid",
        ] {
            assert!(target(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn event_stream_handles_multiline_utf8_notifications_and_arbitrary_chunks() {
        let mut events = Events::default();
        let mut messages = Vec::new();
        for c in ": comment\r\n\r\nid: 1\r\nevent: message\r\ndata: {\"jsonrpc\":\"2.0\",\r\ndata:\"method\":\"notifications/message\",\"params\":{\"note\":\"验证\"}}\r\n\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"ok\":true}}\n\n".bytes(){
            if let Some(message)=events.feed(c).unwrap(){messages.push(message);}
        }
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0]["params"]["note"], "验证");
        assert_eq!(messages[1]["result"]["ok"], true);
    }

    #[test]
    fn redirects_are_never_followed_and_errors_do_not_expose_their_body() {
        let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/mcp", socket.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            use std::io::{Read, Write};
            let (mut connection, _) = socket.accept().unwrap();
            let mut buf = [0u8; 8192];
            connection.read_exact(&mut buf[..4]).unwrap();
            assert_eq!(&buf[..4], b"POST");
            connection
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let _ = connection.read(&mut buf).unwrap();
            connection.write_all(b"HTTP/1.1 307 Temporary Redirect\r\nLocation: http://127.0.0.1:1/other\r\nContent-Length: 5\r\nConnection: close\r\n\r\nTOKEN").unwrap();
        });
        let ticket = Jobs::default()
            .reserve(&uuid::Uuid::new_v4().to_string(), None)
            .unwrap();
        let mut client = Http::new(&ticket, &endpoint).unwrap();
        let error = client.request(1, "initialize", json!({})).unwrap_err();
        server.join().unwrap();
        assert_eq!(error, STATUS);
    }

    #[test]
    fn deadline_interrupts_a_pending_request() {
        let ticket = Jobs::default()
            .reserve(&uuid::Uuid::new_v4().to_string(), None)
            .unwrap();
        let error = wait::<()>(
            &ticket,
            Instant::now() + Duration::from_millis(20),
            std::future::pending(),
        )
        .unwrap_err();
        assert_eq!(error, TIMEOUT);
    }
}
