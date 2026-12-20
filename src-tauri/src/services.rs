use base64::Engine;
use serde::Serialize;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::{Component, Path};
use std::time::Duration;
use utermd_local::daemon::{Client, TaskCursor};

#[derive(Serialize, Debug)]
pub struct Probe {
    ready: bool,
    status: Option<u16>,
}

#[tauri::command]
pub async fn service_probe(
    port: u16,
    path: String,
    available: bool,
    budget_ms: Option<u64>,
) -> Result<Probe, &'static str> {
    let probe = probe_local(port, path, available);
    if let Some(ms) = budget_ms {
        return tokio::time::timeout(Duration::from_millis(ms.min(2_000)), probe)
            .await
            .unwrap_or(Ok(Probe {
                ready: false,
                status: None,
            }));
    }
    probe.await
}

async fn probe_local(port: u16, path: String, available: bool) -> Result<Probe, &'static str> {
    if port == 0
        || path.len() > 512
        || (!path.is_empty()
            && (!path.starts_with('/')
                || path.starts_with("//")
                || path.contains(['\\', '#'])
                || path.chars().any(char::is_whitespace)
                || path.chars().any(char::is_control)))
    {
        return Err("SERVICE_PROBE_INVALID");
    }
    let addresses = [
        SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port),
        SocketAddr::new(IpAddr::V6(Ipv6Addr::LOCALHOST), port),
    ];
    if available {
        let mut free = false;
        for address in addresses {
            match std::net::TcpListener::bind(address) {
                Ok(_) => free = true,
                Err(e)
                    if e.kind() == std::io::ErrorKind::AddrNotAvailable
                        || e.kind() == std::io::ErrorKind::Unsupported =>
                {
                    continue
                }
                Err(_) => {
                    return Ok(Probe {
                        ready: false,
                        status: None,
                    })
                }
            }
        }
        return Ok(Probe {
            ready: free,
            status: None,
        });
    }
    if path.is_empty() {
        for address in addresses {
            if let Ok(Ok(_)) = tokio::time::timeout(
                Duration::from_millis(450),
                tokio::net::TcpStream::connect(address),
            )
            .await
            {
                return Ok(Probe {
                    ready: true,
                    status: None,
                });
            }
        }
        return Ok(Probe {
            ready: false,
            status: None,
        });
    }
    // A project's readiness check must not follow a redirect or pass through a proxy.
    // 项目就绪检查不跟随重定向，也不通过代理访问。
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(1))
        .build()
        .map_err(|_| "SERVICE_PROBE_INVALID")?;
    for address in addresses {
        if let Ok(response) = client.get(format!("http://{address}{path}")).send().await {
            return Ok(Probe {
                ready: response.status().is_success(),
                status: Some(response.status().as_u16()),
            });
        }
    }
    Ok(Probe {
        ready: false,
        status: None,
    })
}

#[derive(Serialize)]
pub struct LogBatch {
    id: String,
    generation: String,
    sequence: u64,
    gap: bool,
    exited: bool,
    chunks: Vec<(u64, String)>,
    error: Option<String>,
}

#[tauri::command]
pub async fn service_logs(
    app: tauri::AppHandle,
    cursors: Vec<TaskCursor>,
) -> Result<Vec<LogBatch>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if cursors.is_empty()
            || cursors.len() > 16
            || cursors
                .iter()
                .any(|c| c.id.len() > 100 || c.generation.len() > 100)
        {
            return Err("JAVA_TASK_INVALID".into());
        }
        let path = crate::sessions::local_root(&app)?;
        let client = Client::connect(&path).map_err(|e| e.to_string())?;
        let values = client.task_logs(cursors).map_err(|e| e.to_string())?;
        Ok(values
            .into_iter()
            .map(|v| LogBatch {
                id: v.id,
                generation: v.generation,
                sequence: v.sequence,
                exited: v.exited,
                gap: v.gap,
                chunks: v
                    .chunks
                    .into_iter()
                    .map(|(time, chunk)| {
                        (
                            time,
                            base64::engine::general_purpose::STANDARD.encode(chunk),
                        )
                    })
                    .collect(),
                error: v.error,
            })
            .collect())
    })
    .await
    .map_err(|_| "SERVICE_LOG_READ")?
}

#[tauri::command]
pub async fn service_export(window: tauri::WebviewWindow, data: String) -> Result<bool, String> {
    if data.len() > 8 * 1024 * 1024 {
        return Err("SERVICE_EXPORT_LIMIT".into());
    }
    crate::files::export_text(window, data, "ubench.log", "log", "SERVICE_EXPORT_FAILED").await
}

fn source(directory: &str, relative: &str) -> Result<String, &'static str> {
    let failure = "SERVICE_SOURCE";
    let candidate = Path::new(relative);
    if relative.is_empty()
        || relative.len() > 2048
        || !candidate
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
        || relative.contains(['\0', '\r', '\n'])
    {
        return Err(failure);
    }
    if let Ok((_, file)) = crate::files::resolve(directory, relative) {
        if file.is_file() {
            return Ok(relative.to_owned());
        }
    }
    if !relative.ends_with(".java") {
        return Err(failure);
    }
    let root = Path::new(directory).canonicalize().map_err(|_| failure)?;
    if !root.is_dir() {
        return Err(failure);
    }
    // A Maven module may be nested. Require a unique package path within the task root.
    // Maven 模块可能嵌套，仅打开任务目录中唯一匹配的包路径。
    let mut found = None;
    for (i, item) in ignore::WalkBuilder::new(&root)
        .max_depth(Some(32))
        .follow_links(false)
        .build()
        .enumerate()
    {
        if i >= 40000 {
            return Err(failure);
        }
        let Ok(item) = item else { continue };
        if !item.file_type().is_some_and(|kind| kind.is_file()) || !item.path().ends_with(candidate)
        {
            continue;
        }
        if found.is_some() {
            return Err(failure);
        }
        let path = item
            .path()
            .strip_prefix(&root)
            .map_err(|_| failure)?
            .to_str()
            .ok_or(failure)?;
        crate::files::resolve(directory, path).map_err(|_| failure)?;
        found = Some(path.to_owned());
    }
    found.ok_or(failure)
}

#[tauri::command]
pub async fn service_source(directory: String, relative: String) -> Result<String, &'static str> {
    tauri::async_runtime::spawn_blocking(move || source(&directory, &relative))
        .await
        .map_err(|_| "SERVICE_SOURCE")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[tokio::test]
    async fn probes_only_target_loopback_and_require_success() {
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = socket.local_addr().unwrap().port();
        assert!(
            !service_probe(port, "".into(), true, None)
                .await
                .unwrap()
                .ready
        );
        for invalid in [
            "//example.com",
            "/\\example.com",
            "https://example.com",
            "/a\nx",
            "/a#x",
        ] {
            assert!(service_probe(port, invalid.into(), false, None)
                .await
                .is_err());
        }
        let server = tokio::spawn(async move {
            for status in ["302 Found", "503 Unavailable", "204 No Content"] {
                let (mut stream, _) = socket.accept().await.unwrap();
                let mut data = [0; 1024];
                let size = stream.read(&mut data).await.unwrap();
                assert!(String::from_utf8_lossy(&data[..size]).starts_with("GET /health HTTP/"));
                let message=format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nLocation: http://127.0.0.1:{port}/other\r\nConnection: close\r\n\r\n");
                stream.write_all(message.as_bytes()).await.unwrap();
            }
        });
        for code in [302, 503, 204] {
            let result = service_probe(port, "/health".into(), false, Some(1000))
                .await
                .unwrap();
            assert_eq!(result.status, Some(code));
            assert_eq!(result.ready, code == 204);
        }
        server.await.unwrap();
        assert!(
            !service_probe(port, "".into(), false, None)
                .await
                .unwrap()
                .ready
        );
    }

    #[tokio::test]
    async fn readiness_probe_respects_the_remaining_group_budget() {
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = socket.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (mut stream, _) = socket.accept().await.unwrap();
            tokio::time::sleep(Duration::from_millis(300)).await;
            let _ = stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")
                .await;
        });
        let result = service_probe(port, "/health".into(), false, Some(30))
            .await
            .unwrap();
        assert!(!result.ready);
        server.abort();
    }

    #[test]
    fn stack_sources_stay_in_project_and_do_not_guess_ambiguous_modules() {
        let dir = tempfile::tempdir().unwrap();
        let directory = dir.path().to_str().unwrap();
        let candidate = "com/acme/App.java";
        assert!(source(directory, "../file").is_err());
        assert!(source(directory, "/tmp/test").is_err());
        for group in ["server", "second"] {
            let path = dir.path().join(group).join("src/main/java").join(candidate);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "").unwrap();
            let result = source(directory, candidate);
            if group == "server" {
                assert_eq!(Path::new(directory).join(result.unwrap()), path);
            } else {
                assert!(result.is_err());
            }
        }
    }
}
