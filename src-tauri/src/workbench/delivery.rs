use super::{background, project, Result};
use crate::git::{revision, run};
use crate::github::{gh_input, gh_json, remote_slug};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const NO_GATE: &str = "发布条件未满足。请刷新版本、来源分支和远程回归结果。";
const NO_REMOTE: &str = "请为此项目配置 github.com 的 origin 远程仓库。";
const SIZE: usize = 256 * 1024;
const WORKFLOW: &str = ".github/workflows/uterm-release.yml";

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub(crate) enum Operation {
    Inspect,
    Remote,
    Save {
        head: String,
        tag: String,
        notes: String,
    },
    Verify {
        path: String,
        key: String,
        version: String,
    },
    Publish {
        head: String,
        repository: String,
        confirmation: String,
        mode: String,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Candidate {
    repo: Option<String>,
    branch: String,
    head: String,
    clean: bool,
    managed: bool,
    workflow_ok: bool,
    version: String,
    versions: Vec<(String, String)>,
    tag: String,
    version_ok: bool,
    path: String,
    notes: String,
    notes_ok: bool,
    previous: String,
    commits: Vec<String>,
}

fn git(dir: &str, args: &[&str]) -> Result<String> {
    Ok(String::from_utf8_lossy(&run(dir, args)?).trim().to_string())
}

fn stable(value: &str) -> bool {
    semver::Version::parse(value).is_ok_and(|v| {
        v.pre.is_empty() && v.build.is_empty() && v.major.max(v.minor).max(v.patch) <= 65535
    })
}

fn bilingual(version: &str, content: &str) -> bool {
    let Some(rest) = content
        .trim()
        .strip_prefix(&format!("# uBench {version}\n"))
        .and_then(|s| s.trim_start_matches('\n').strip_prefix("## 中文\n"))
    else {
        return false;
    };
    let Some((chinese, english)) = rest.split_once("\n## English\n") else {
        return false;
    };
    [chinese, english].iter().all(|s| {
        let section = s.trim().to_ascii_lowercase();
        !matches!(section.as_str(), "" | "todo" | "tbd")
            && !regex::Regex::new(r"^u(bench|term) [\d.]+ (发布。|release\.)$")
                .unwrap()
                .is_match(&section)
    })
}

fn blob(dir: &str, head: &str, path: &str) -> Result<Option<String>> {
    let value = match run(dir, &["cat-file", "blob", &format!("{head}:{path}")]) {
        Ok(bytes) => bytes,
        Err(error)
            if error.contains("does not exist in")
                || error.contains("exists on disk, but not in") =>
        {
            return Ok(None)
        }
        Err(error) => return Err(error),
    };
    if value.len() > SIZE {
        return Err("版本文件或发布说明超过 256 KB。".into());
    }
    Ok(Some(
        String::from_utf8(value)
            .map_err(|_| "版本文件不是有效的 UTF-8。")?
            .replace("\r\n", "\n"),
    ))
}

fn inspect(dir: &str) -> Result<Candidate> {
    if project(dir)? != project(&git(dir, &["rev-parse", "--show-toplevel"])?)? {
        return Err("请选择 Git 工作目录的根目录后再执行任务。".into());
    }
    let repo = git(dir, &["remote", "get-url", "origin"])
        .ok()
        .and_then(|s| remote_slug(&s));
    let branch = git(dir, &["branch", "--show-current"])?;
    let head = revision(dir, "HEAD")?;
    let clean = run(
        dir,
        &["status", "--porcelain=v1", "-z", "--untracked-files=normal"],
    )?
    .is_empty()
        && !crate::git::rewrite::operation_in_progress(dir)?;
    let workflow_ok = blob(dir, &head, WORKFLOW)?
        .is_some_and(|s| s.contains("uBench-v*") && s.contains("workflow_dispatch"));
    let managed = workflow_ok
        || repo
            .as_deref()
            .is_some_and(|r| r.eq_ignore_ascii_case("YondFane/uBench"));
    let mut versions = Vec::new();
    for path in [
        "package.json",
        "src-tauri/tauri.conf.json",
        "src-tauri/Cargo.toml",
        "Cargo.toml",
    ] {
        let content = blob(dir, &head, path)?;
        if content.is_none() && (!managed || path == "Cargo.toml") {
            continue;
        }
        let content = content.unwrap_or_default();
        let version = if path.ends_with(".json") {
            serde_json::from_str::<Value>(&content)
                .ok()
                .and_then(|obj| obj["version"].as_str().map(str::to_owned))
        } else {
            content.split("[package]").nth(1).and_then(|section| {
                section
                    .lines()
                    .take_while(|line| !line.trim_start().starts_with('['))
                    .find_map(|line| {
                        let (k, v) = line.split_once('=')?;
                        (k.trim() == "version").then(|| {
                            v.split('#')
                                .next()
                                .unwrap_or_default()
                                .trim()
                                .trim_matches(['\'', '"'])
                                .to_owned()
                        })
                    })
            })
        };
        if version.is_some() || managed && path != "Cargo.toml" {
            versions.push((path.into(), version.unwrap_or_default()));
        }
    }
    let version = versions.first().map(|(_, s)| s.clone()).unwrap_or_default();
    let version_ok = stable(&version) && versions.iter().all(|(_, s)| s == &version);
    let prefix = if managed { "uBench-v" } else { "v" };
    let tag = if stable(&version) {
        format!("{prefix}{version}")
    } else {
        String::new()
    };
    let path = if tag.is_empty() {
        String::new()
    } else {
        format!("release-notes/{tag}.md")
    };
    let notes = if path.is_empty() {
        String::new()
    } else {
        blob(dir, &head, &path)?.unwrap_or_default()
    };
    let notes_ok = if managed {
        bilingual(&version, &notes)
    } else {
        !matches!(
            notes.trim().to_ascii_lowercase().as_str(),
            "" | "todo" | "tbd"
        )
    };
    let previous = git(
        dir,
        &[
            "describe",
            "--tags",
            "--match",
            &format!("{prefix}[0-9]*"),
            "--abbrev=0",
            &format!("{head}^"),
        ],
    )
    .unwrap_or_default();
    let range = if previous.is_empty() {
        head.clone()
    } else {
        format!(
            "{}..{head}",
            revision(dir, &format!("refs/tags/{previous}"))?
        )
    };
    let commits = git(
        dir,
        &["log", "--max-count=60", "--format=%h %s", &range, "--"],
    )?
    .lines()
    .map(|line| line.chars().take(300).collect())
    .collect();
    Ok(Candidate {
        repo,
        branch,
        head,
        clean,
        managed,
        workflow_ok,
        version,
        versions,
        tag,
        version_ok,
        path,
        notes,
        notes_ok,
        previous,
        commits,
    })
}

fn verify(dir: &str, path: &str, key: &str, version: &str) -> Result<Value> {
    if !stable(version)
        || key.trim().is_empty()
        || key.len() > 8192
        || ![
            ".exe",
            ".app.tar.gz",
            ".AppImage",
            ".tar.gz",
            ".zip",
            ".msi",
            ".deb",
            ".dmg",
        ]
        .iter()
        .any(|ext| path.ends_with(ext))
    {
        return Err("请填写有效的版本、公钥和项目内的更新包路径。".into());
    }
    let (_, file) = crate::files::resolve(dir, path)?;
    let (_, sig) = crate::files::resolve(dir, &format!("{path}.sig"))?;
    let signature = String::from_utf8(crate::files::read_bytes(&sig, 8192)?)
        .map_err(|_| "无法读取更新包签名。")?;
    let meta = std::fs::metadata(&file).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > crate::downloads::LIMIT {
        return Err("更新包大小或类型无效。".into());
    }
    let config = tauri_plugin_updater::Config {
        pubkey: key.trim().into(),
        require_signed_version: true,
        ..Default::default()
    };
    let mut hash = Sha256::new();
    let mut bytes = 0u64;
    crate::updates::verify_file_with(&file, signature.trim(), version, &config, |chunk| {
        hash.update(chunk);
        bytes += chunk.len() as u64;
    })
    .map_err(|_| "更新包、签名、公钥或版本不匹配。")?;
    let after = std::fs::metadata(&file).map_err(|e| e.to_string())?;
    if bytes != meta.len() || after.len() != bytes || meta.modified().ok() != after.modified().ok()
    {
        return Err("文件已更改，请重新验证。".into());
    }
    Ok(
        json!({"name":path,"bytes":bytes,"digest":format!("sha256:{:x}",hash.finalize()),"version":version}),
    )
}

fn summarize(
    candidate: &Candidate,
    branch: &Value,
    tags: &Value,
    runs: &Value,
    releases: &Value,
) -> Result<Value> {
    let history = releases.as_array().ok_or(NO_GATE)?;
    let latest = history.iter().find(|r| r["tag_name"] == candidate.tag);
    let published = latest.is_some_and(|r| r["draft"] == false);
    let assets=latest.and_then(|r|r["assets"].as_array()).into_iter().flatten().map(|a|json!({
        "name":a["name"],"bytes":a["size"],"digest":a["digest"],"url":a["browser_download_url"]
    })).collect::<Vec<_>>();
    let versions=history.iter().map(|r|json!({"tag":r["tag_name"],"url":r["html_url"],"date":r["published_at"],"draft":r["draft"]})).collect::<Vec<_>>();
    let refname = format!("refs/tags/{}", candidate.tag);
    let tag = tags
        .as_array()
        .ok_or(NO_GATE)?
        .iter()
        .find(|t| t["ref"] == refname);
    let source_ok = branch["object"]["sha"] == candidate.head
        && (!candidate.managed || candidate.workflow_ok && candidate.branch == "release");
    let tag_ok = tag.is_none_or(|t| t["object"]["sha"] == candidate.head);
    let mut checked = std::collections::HashSet::new();
    let mut ci = true;
    let mut busy = false;
    let mut workflows = Vec::new();
    for run in runs["workflow_runs"].as_array().ok_or(NO_GATE)? {
        if run["head_sha"] != candidate.head {
            continue;
        }
        let path = run["path"].as_str().unwrap_or_default();
        let release = path == WORKFLOW;
        if release && run["status"] != "completed" {
            busy = true;
        }
        if !release
            && run["event"] == "push"
            && run["head_branch"] == candidate.branch
            && (!candidate.managed || path == ".github/workflows/uterm.yml")
            && !path.is_empty()
            && checked.insert(path)
        {
            ci &= run["status"] == "completed" && run["conclusion"] == "success";
        }
        workflows.push(json!({"id":run["id"],"event":run["event"],"name":run["name"],"status":run["status"],"conclusion":run["conclusion"],"url":run["html_url"],"branch":run["head_branch"],"date":run["created_at"],"updated":run["updated_at"],"release":release}));
    }
    ci &= !checked.is_empty();
    let mode = if candidate.managed {
        if tag.is_some() {
            "dispatch"
        } else {
            "tag"
        }
    } else {
        "create"
    };
    let can_publish = ci
        && source_ok
        && tag_ok
        && !published
        && !busy
        && candidate.clean
        && candidate.notes_ok
        && candidate.version_ok
        && (!candidate.managed || candidate.workflow_ok && candidate.branch == "release")
        && (candidate.managed || latest.is_none());
    Ok(
        json!({"sourceOk":source_ok,"tagOk":tag_ok,"ci":ci,"busy":busy,"published":published,"mode":mode,
        "canPublish":can_publish,"workflows":workflows,"history":versions,"assets":assets}),
    )
}

const INCOMPLETE: &str = "远程记录不完整，无法确认目标版本或检查状态。请在 GitHub 核对。";

fn history(candidate: &Candidate, api: impl Fn(&str) -> Result<Value>) -> Result<(Value, Value)> {
    // Do not authorize a release from a partial set of checks or the most recent tags alone.
    // 不能只凭部分检查记录或最近的标签授权发布。
    let mut runs = Vec::new();
    let mut identities = std::collections::HashSet::new();
    let mut count = None;
    let mut page = 1;
    loop {
        let suffix = if page == 1 {
            String::new()
        } else {
            format!("&page={page}")
        };
        let mut data = api(&format!(
            "actions/runs?head_sha={}&per_page=30{suffix}",
            candidate.head
        ))?;
        let total = usize::try_from(data["total_count"].as_u64().ok_or(INCOMPLETE)?)
            .map_err(|_| INCOMPLETE)?;
        if total > 300 || *count.get_or_insert(total) != total {
            return Err(INCOMPLETE.into());
        }
        let batch = data["workflow_runs"].as_array_mut().ok_or(INCOMPLETE)?;
        if batch.len() != 30.min(total.saturating_sub(runs.len()))
            || batch.iter().any(|r| {
                r["head_sha"] != candidate.head
                    || r["id"].as_u64().is_none_or(|id| !identities.insert(id))
            })
        {
            return Err(INCOMPLETE.into());
        }
        runs.append(batch);
        if runs.len() == total {
            break;
        }
        page += 1;
    }
    let mut versions = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for page in 1..=20 {
        let suffix = if page == 1 {
            String::new()
        } else {
            format!("&page={page}")
        };
        let mut data = api(&format!("releases?per_page=20{suffix}"))?;
        let batch = data.as_array_mut().ok_or(INCOMPLETE)?;
        let mut done = batch.len() < 20 || candidate.tag.is_empty();
        for entry in batch {
            let tag = entry["tag_name"].as_str().ok_or(INCOMPLETE)?;
            if !seen.insert(tag.to_owned()) || !entry["draft"].is_boolean() {
                return Err(INCOMPLETE.into());
            }
            if tag == candidate.tag {
                done = true;
            } else {
                entry["assets"] = Value::Null;
            }
            versions.push(json!({"tag_name":entry["tag_name"],"html_url":entry["html_url"],"published_at":entry["published_at"],"draft":entry["draft"],"assets":entry["assets"].take()}));
        }
        if done {
            return Ok((json!({"workflow_runs":runs}), Value::Array(versions)));
        }
    }
    Err(INCOMPLETE.into())
}

fn remote(dir: &str, candidate: &Candidate) -> Result<Value> {
    let repo = candidate.repo.as_deref().ok_or(NO_REMOTE)?;
    let api = |path: &str| gh_json(dir, &["api", &format!("repos/{repo}/{path}")]);
    let branch = if candidate.branch.is_empty() {
        Value::Null
    } else {
        let name = candidate
            .branch
            .bytes()
            .map(|byte| {
                if byte.is_ascii_alphanumeric() || b"-_./".contains(&byte) {
                    (byte as char).to_string()
                } else {
                    format!("%{byte:02X}")
                }
            })
            .collect::<String>();
        api(&format!("git/ref/heads/{name}"))?
    };
    let tags = if !candidate.tag.is_empty() {
        api(&format!("git/matching-refs/tags/{}", candidate.tag))?
    } else {
        json!([])
    };
    let (runs, releases) = history(candidate, api)?;
    summarize(candidate, &branch, &tags, &runs, &releases)
}

fn request(
    candidate: &Candidate,
    remote: &Value,
    head: &str,
    repository: &str,
    confirmation: &str,
    mode: &str,
) -> Result<(String, Value)> {
    if candidate.head != head
        || candidate.repo.as_deref() != Some(repository)
        || !candidate.version_ok
        || candidate.managed && !candidate.workflow_ok
        || !candidate.clean
        || !candidate.notes_ok
        || remote["canPublish"] != true
        || remote["mode"] != mode
        || confirmation != format!("{repository}@{}", candidate.tag)
    {
        return Err(NO_GATE.into());
    }
    match mode {
        "tag" if candidate.managed && candidate.branch == "release" => Ok((
            "git/refs".into(),
            json!({"ref":format!("refs/tags/{}",candidate.tag),"sha":candidate.head}),
        )),
        "dispatch" if candidate.managed && candidate.branch == "release" => Ok((
            "actions/workflows/uterm-release.yml/dispatches".into(),
            json!({"ref":"release","inputs":{"tag":candidate.tag}}),
        )),
        "create" if !candidate.managed => Ok((
            "releases".into(),
            json!({"tag_name":candidate.tag,"target_commitish":candidate.head,"body":candidate.notes,"name":candidate.tag,"draft":false}),
        )),
        _ => Err(NO_GATE.into()),
    }
}

static PUBLISH: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn save(dir: &str, head: &str, tag: &str, notes: &str) -> Result<Value> {
    use std::io::Write;
    let candidate = inspect(dir)?;
    if candidate.head != head
        || !candidate.version_ok
        || candidate.tag != tag
        || notes.trim().is_empty()
        || notes.len() > SIZE
        || notes.contains('\0')
        || candidate.managed && !bilingual(&candidate.version, notes)
    {
        return Err("请核对版本，并填写完整的发布说明。".into());
    }
    let root = project(dir)?;
    let folder = root.join("release-notes");
    if let Err(err) = std::fs::create_dir(&folder) {
        if err.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(err.to_string());
        }
    }
    if !folder
        .symlink_metadata()
        .is_ok_and(|m| m.is_dir() && !crate::files::unsafe_copy_entry(&m))
    {
        return Err("文件路径无效。".into());
    }
    let path = root.join(&candidate.path);
    let conflict = "发布说明已被修改，请在文件编辑器中核对。";
    if path.try_exists().map_err(|e| e.to_string())? {
        crate::files::reject_copy_link(&path)?;
        let bytes = crate::files::read_bytes(&path, SIZE)?;
        if candidate.notes.is_empty()
            || String::from_utf8_lossy(&bytes).replace("\r\n", "\n") != candidate.notes
        {
            return Err(conflict.into());
        }
        crate::files::save(
            dir,
            &candidate.path,
            notes,
            &crate::files::version(&bytes),
            false,
        )?;
    } else {
        if !candidate.notes.is_empty() {
            return Err(conflict.into());
        }
        let mut output = tempfile::NamedTempFile::new_in(&folder).map_err(|e| e.to_string())?;
        output
            .write_all(notes.as_bytes())
            .and_then(|_| output.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        output.persist_noclobber(path).map_err(|e| e.to_string())?;
    }
    Ok(json!({"path":candidate.path}))
}

fn delivery(dir: &str, operation: Operation) -> Result<Value> {
    project(dir)?;
    match operation {
        Operation::Inspect | Operation::Remote => {
            let candidate = inspect(dir)?;
            let status = if matches!(operation, Operation::Remote) {
                Some(remote(dir, &candidate)?)
            } else {
                None
            };
            Ok(json!({"candidate":candidate,"remote":status}))
        }
        Operation::Save { head, tag, notes } => save(dir, &head, &tag, &notes),
        Operation::Verify { path, key, version } => verify(dir, &path, &key, &version),
        Operation::Publish {
            head,
            repository,
            confirmation,
            mode,
        } => {
            let _lease = PUBLISH
                .try_lock()
                .map_err(|_| "正在提交发布请求，请稍后刷新。")?;
            let candidate = inspect(dir)?;
            if candidate.head != head
                || candidate.repo.as_deref() != Some(&repository)
                || confirmation != format!("{repository}@{}", candidate.tag)
            {
                return Err(NO_GATE.into());
            }
            let status = remote(dir, &candidate)?;
            // Bind approval to the exact repository, commit, tag and action through the final check.
            // 在最终检查时仍将审批绑定到确切的仓库、提交、标签和操作。
            let final_state = inspect(dir)?;
            if candidate.branch != final_state.branch {
                return Err(NO_GATE.into());
            }
            let (path, payload) = request(
                &final_state,
                &status,
                &head,
                &repository,
                &confirmation,
                &mode,
            )?;
            let sent = gh_input(
                dir,
                &[
                    "api",
                    "--method",
                    "POST",
                    &format!("repos/{repository}/{path}"),
                    "--input",
                    "-",
                ],
                Some(payload.to_string().into_bytes()),
            );
            // Even a failed POST may have reached GitHub. Preserve the last run seen before sending.
            // 即使 POST 报错，GitHub 也可能已收到请求。保留发送前最新的运行编号。
            let last_run = status["workflows"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|run| run["release"] == true)
                .filter_map(|run| run["id"].as_u64())
                .max()
                .unwrap_or(0);
            Ok(json!({
                "submitted": sent.is_ok(), "error": sent.err(),
                "mode": mode, "head": head, "lastRun": last_run
            }))
        }
    }
}

#[tauri::command]
pub(crate) async fn workbench_delivery(directory: String, operation: Operation) -> Result<Value> {
    background(move || delivery(&directory, operation)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Candidate {
        Candidate {
            repo: Some("example/desktop".into()),
            branch: "release".into(),
            head: "abc".into(),
            managed: true,
            workflow_ok: true,
            clean: true,
            version: "1.2.3".into(),
            versions: vec![],
            tag: "uBench-v1.2.3".into(),
            version_ok: true,
            path: String::new(),
            notes: String::new(),
            notes_ok: true,
            previous: String::new(),
            commits: vec![],
        }
    }
    #[test]
    fn approvals_cannot_be_reused_across_tag_dispatch_or_branch_changes() {
        let mut candidate = sample();
        let branch = json!({"object":{"sha":"abc"}});
        let checks = json!({"workflow_runs":[{"path":".github/workflows/uterm.yml","head_sha":"abc","event":"push","head_branch":"release","status":"completed","conclusion":"success"}]});
        let gate = |c: &Candidate, tags: Value, checks: &Value| {
            summarize(c, &branch, &tags, checks, &json!([])).unwrap()
        };
        let result = gate(&candidate, json!([]), &checks);
        assert_eq!(result["canPublish"], true);
        let approve = |c: &Candidate, remote: &Value, expected: &str| {
            request(
                c,
                remote,
                expected,
                "example/desktop",
                "example/desktop@uBench-v1.2.3",
                "tag",
            )
        };
        assert_eq!(approve(&candidate, &result, "abc").unwrap().1["sha"], "abc");
        assert!(approve(&candidate, &result, "def").is_err());
        let tag = json!([{"ref":"refs/tags/uBench-v1.2.3","object":{"sha":"abc"}}]);
        assert!(approve(&candidate, &gate(&candidate, tag, &checks), "abc").is_err());
        let mut rerun = checks.clone();
        rerun["workflow_runs"][0]["conclusion"] = json!("failure");
        rerun["workflow_runs"]
            .as_array_mut()
            .unwrap()
            .push(checks["workflow_runs"][0].clone());
        assert_eq!(gate(&candidate, json!([]), &rerun)["ci"], false);
        candidate.branch = "preview".into();
        assert_eq!(gate(&candidate, json!([]), &checks)["sourceOk"], false);
        assert!(approve(&candidate, &result, "abc").is_err());
    }
    #[test]
    fn later_pages_can_block_publication_and_missing_pages_never_pass() {
        let candidate = sample();
        let api = |path: &str| -> Result<Value> {
            let later = path.ends_with("&page=2");
            if path.starts_with("actions/") {
                let mut batch = Vec::new();
                for index in if later { 30..31 } else { 0..30 } {
                    batch.push(json!({"head_sha":"abc","id":index,"status":if later {"in_progress"}else{"completed"},"path":if later {WORKFLOW}else{".github/workflows/uterm.yml"},"event":"push","head_branch":"release","conclusion":"success"}));
                }
                Ok(json!({"total_count":31,"workflow_runs":batch}))
            } else if later {
                Ok(
                    json!([{"tag_name":candidate.tag,"draft":false,"assets":[{"name":"signed.zip"}]}]),
                )
            } else {
                Ok(Value::Array(
                    (0..20)
                        .map(|i| json!({"tag_name":format!("older-{i}"),"draft":false}))
                        .collect(),
                ))
            }
        };
        let (checks, releases) = history(&candidate, api).unwrap();
        let result = summarize(
            &candidate,
            &json!({"object":{"sha":"abc"}}),
            &json!([]),
            &checks,
            &releases,
        )
        .unwrap();
        assert_eq!(result["ci"], true);
        assert_eq!(result["busy"], true);
        assert_eq!(result["published"], true);
        assert_eq!(result["canPublish"], false);
        assert_eq!(result["assets"][0]["name"], "signed.zip");
        assert!(history(&candidate, |path| api(path.trim_end_matches("&page=2"))).is_err());
        assert!(history(&candidate, |path| if path.starts_with("releases") {
            api("releases")
        } else {
            api(path)
        })
        .is_err());
        assert!(history(&candidate, |_| Ok(
            json!({"total_count":1,"workflow_runs":[]})
        ))
        .is_err());
    }
    #[test]
    fn committed_versions_and_notes_only() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let dir = root.to_str().unwrap();
        git(dir, &["init", "-b", "release"]).unwrap();
        for (file, content) in [
            ("package.json", r#"{"version":"1.2.3"}"#),
            ("src-tauri/tauri.conf.json", r#"{"version":"1.2.3"}"#),
            ("src-tauri/Cargo.toml", "[package]\nversion = \"1.2.3\""),
            (WORKFLOW, "on: [uBench-v*, workflow_dispatch]"),
            (
                "release-notes/uBench-v1.2.3.md",
                "# uBench 1.2.3\n\n## 中文\n\n内容\n\n## English\n\nNotes",
            ),
        ] {
            let path = root.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, content).unwrap();
        }
        git(dir, &["add", "."]).unwrap();
        git(
            dir,
            &[
                "-c",
                "user.name=Bench",
                "-c",
                "user.email=qa@example.test",
                "commit",
                "-m",
                "test",
            ],
        )
        .unwrap();
        let result = inspect(dir).unwrap();
        assert!(result.clean && result.version_ok && result.notes_ok && result.managed);
        std::fs::write(root.join("package.json"), "{}").unwrap();
        let changed = inspect(dir).unwrap();
        assert!(!changed.clean);
        assert_eq!(changed.version, "1.2.3");
        assert!(!bilingual("1.2.3", &result.notes.replace("Notes", "TBD")));
        assert!(save(dir, &result.head, &result.tag, "TODO").is_err());
        let notes = result.notes.replace("Notes", "Details");
        save(dir, &result.head, &result.tag, &notes).unwrap();
        assert!(save(dir, &result.head, &result.tag, &result.notes).is_err());
        assert_eq!(
            std::fs::read_to_string(root.join(&result.path)).unwrap(),
            notes
        );
        assert!(!stable("1.2.3-rc.1"));
        assert!(!stable("1.2.70000"));
    }
}
