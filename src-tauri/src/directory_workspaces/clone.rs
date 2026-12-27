use super::{project_destination, publish_project, workspace_root, DirectoryProject, CANCELLED};
use std::io::{Read, Seek};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU8, Ordering};
use std::time::{Duration, Instant};
use utermd_local::BackgroundChild;

const INVALID: &str = "请输入 HTTP、HTTPS、SSH 仓库地址或本地仓库绝对路径。";
const CREDENTIALS: &str = "请移除地址中的凭据，使用 Git 凭据管理器或 SSH 密钥。";
const CANCEL: &str = "克隆已取消。";
const FAILED: &str = "克隆失败，请检查仓库地址、访问权限和本地可用空间。";

fn protocols(source: &str) -> Result<&'static str, &'static str> {
    if source.is_empty()
        || source.len() > 4096
        || source.starts_with('-')
        || source.chars().any(char::is_control)
    {
        return Err(INVALID);
    }
    if Path::new(source).is_absolute() {
        return if source.starts_with("//") || !Path::new(source).is_dir() {
            Err(INVALID)
        } else {
            Ok("file")
        };
    }
    if source.chars().any(char::is_whitespace) || source.contains(['\\', '?', '#']) {
        return Err(INVALID);
    }
    if let Some((scheme, rest)) = source.split_once("://") {
        if !matches!(scheme, "https" | "http" | "ssh") || rest.starts_with('/') {
            return Err(INVALID);
        }
        let url = tauri::Url::parse(source).map_err(|_| INVALID)?;
        if url.password().is_some() || (scheme != "ssh" && !url.username().is_empty()) {
            return Err(CREDENTIALS);
        }
        if url.host_str().is_none_or(|host| host.starts_with('-'))
            || url.username().starts_with('-')
            || url.path().trim_matches('/').is_empty()
        {
            return Err(INVALID);
        }
    } else {
        // Only accept the SSH shorthand, never Git's remote helper syntax.
        // 仅接受 SSH 简写，不允许 Git 的外部协议助手语法。
        let (host, path) = source.split_once(':').ok_or(INVALID)?;
        let host = match host.split_once('@') {
            Some((user, host)) if !user.is_empty() && !user.contains('/') => host,
            Some(_) => return Err(INVALID),
            None => host,
        };
        if host.is_empty()
            || host.starts_with('-')
            || !host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || ".-_".contains(c))
            || path.contains(':')
            || matches!(host, "http" | "https" | "ssh" | "file")
            || path.trim_matches('/').is_empty()
        {
            return Err(INVALID);
        }
    }
    Ok("http:https:ssh")
}

fn failure(mut log: std::fs::File) -> &'static str {
    // Git diagnostics can contain credentials and private URLs. Only return an error category.
    // Git 的错误输出可能包含凭据和私有地址，只返回错误类别。
    let mut bytes = Vec::new();
    let _ = log
        .rewind()
        .and_then(|_| log.take(8192).read_to_end(&mut bytes));
    let message = String::from_utf8_lossy(&bytes).to_ascii_lowercase();
    if message.contains("host key verification failed") {
        "SSH 主机密钥验证失败，请先在终端核对并信任该主机。"
    } else if [
        "authentication failed",
        "permission denied (publickey",
        "could not read username",
        "could not read password",
        "returned error: 403",
    ]
    .iter()
    .any(|part| message.contains(part))
    {
        "Git 认证失败，请检查凭据管理器、SSH 密钥和仓库权限。"
    } else if [
        "could not resolve",
        "failed to connect",
        "connection timed out",
        "connection refused",
    ]
    .iter()
    .any(|part| message.contains(part))
    {
        "无法连接 Git 服务器，请检查地址和网络。"
    } else {
        FAILED
    }
}

pub(super) fn clone_project(
    source: &str,
    parent: &Path,
    name: &str,
    control: &AtomicU8,
) -> Result<DirectoryProject, String> {
    let allowed = protocols(source)?;
    let root = workspace_root(parent)?;
    if root != parent {
        return Err("工作区根目录已更改。".into());
    }
    let target = project_destination(&root, name)?;
    if control.load(Ordering::Acquire) == CANCELLED {
        return Err(CANCEL.into());
    }
    let staging = tempfile::Builder::new()
        .prefix(".ubench-project-clone-")
        .tempdir_in(&root)
        .map_err(|err| err.to_string())?;
    let log = tempfile::tempfile().map_err(|err| err.to_string())?;
    let mut command = crate::git::git_command(
        ".",
        &["clone", "--quiet", "--no-local", "--", source, "content"],
    );
    command
        .current_dir(staging.path())
        .env("GIT_ALLOW_PROTOCOL", allowed)
        .env("GCM_INTERACTIVE", "Never")
        .env("SSH_ASKPASS_REQUIRE", "never")
        .stdout(Stdio::null())
        .stderr(log.try_clone().map_err(|err| err.to_string())?);
    // Drop the process tree before cleaning the staging directory, including SSH and Git helpers.
    // 清理暂存目录前先终止整个进程树，包括 SSH 和 Git 辅助进程。
    let mut child = BackgroundChild::spawn(&mut command)
        .map_err(|_| "无法启动 Git，请检查 Git 安装和 PATH。")?;
    let start = Instant::now();
    loop {
        if control.load(Ordering::Acquire) == CANCELLED {
            return Err(CANCEL.into());
        }
        if let Some(status) = child.try_wait().map_err(|err| err.to_string())? {
            if !status.success() {
                return Err(failure(log).into());
            }
            break;
        }
        if start.elapsed() >= Duration::from_secs(1800) {
            return Err("克隆超时，请检查网络后重试。".into());
        }
        std::thread::sleep(Duration::from_millis(80));
    }
    drop(child);
    let staged = staging.path().join("content");
    if workspace_root(&staged)? != staged || !staged.join(".git").is_dir() {
        return Err(FAILED.into());
    }
    publish_project(&root, &staged, &target, control, CANCEL)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::directory_workspaces::{scan_directory, COLLISION, RUNNING};
    use std::fs;

    #[test]
    fn clone_accepts_repository_addresses_without_flags_helpers_or_embedded_credentials() {
        for address in [
            "https://github.com/org/repo.git",
            "http://git.lan:8118/group/repo",
            "ssh://git@host:2222/a/b.git",
            "git@host:org/example.git",
            "work-git:team/project",
        ] {
            assert_eq!(protocols(address), Ok("http:https:ssh"));
        }
        for invalid in [
            "",
            "-c",
            "--upload-pack=tool",
            "git clone https://host/project",
            "ext::command",
            "file:///tmp/repo",
            "https://host/",
            "ssh://-oOption/foo",
            "user@-oOption:foo",
            "user@host:repo\nother",
            "user:pass@host:org/repo",
            "user@@host:path",
            "https:/invalid/repo",
            "https://host/a?token=secret",
            "https://token@host/repo",
            "https://user:pass@host/repo",
            "ssh://user:pass@host/repo",
        ] {
            assert!(protocols(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn clone_publishes_only_finished_checkout_without_replacing_existing_entries() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("saved projects");
        let source = tmp.path().join("源 repo");
        fs::create_dir(&source).unwrap();
        fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let source = source.to_str().unwrap();
        let git = |args: &[&str]| crate::git::run(source, args).unwrap();
        git(&["init", "-q"]);
        fs::write(Path::new(source).join("file.txt"), "committed").unwrap();
        git(&["add", "file.txt"]);
        git(&[
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgSign=false",
            "commit",
            "-qm",
            "first",
        ]);
        fs::write(Path::new(source).join("file.txt"), "uncommitted").unwrap();
        let run = |name: &str| clone_project(source, &root, name, &AtomicU8::new(RUNNING));
        for name in ["", "../escape", "a/b", "a\\b", ".hidden", "NUL"] {
            assert!(run(name).is_err());
        }
        let saved = run("新 项目").unwrap();
        assert_eq!(Path::new(&saved.directory), root.join("新 项目"));
        assert_eq!(
            fs::read_to_string(root.join("新 项目/file.txt")).unwrap(),
            "committed"
        );
        assert_eq!(
            crate::git::run(&saved.directory, &["rev-parse", "HEAD"]).unwrap(),
            git(&["rev-parse", "HEAD"])
        );
        assert!(
            !crate::git::run(&saved.directory, &["remote", "get-url", "origin"])
                .unwrap()
                .is_empty()
        );
        assert_eq!(run("新 项目").err().as_deref(), Some(COLLISION));
        assert_eq!(scan_directory(&root).unwrap().projects.len(), 1);
        assert_eq!(
            clone_project(source, &root, "cancel", &AtomicU8::new(CANCELLED))
                .err()
                .as_deref(),
            Some(CANCEL)
        );
        let invalid = tmp.path().join("not-git");
        fs::create_dir(&invalid).unwrap();
        assert!(clone_project(
            invalid.to_str().unwrap(),
            &root,
            "failure",
            &AtomicU8::new(RUNNING)
        )
        .is_err());
        assert_eq!(fs::read_dir(root).unwrap().count(), 1);
    }
}
