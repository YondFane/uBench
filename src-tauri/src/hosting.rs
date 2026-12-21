use crate::{git, github};
use serde::Deserialize;
use serde_json::{json, Value};
use std::process::{Command, Stdio};

fn gitlab_slug(name: &str) -> bool {
    let parts: Vec<_> = name.split('/').collect();
    name.len() <= 255
        && (2..=24).contains(&parts.len())
        && parts.iter().all(|part| {
            !part.is_empty()
                && ![".", ".."].contains(part)
                && !part.starts_with('-')
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
}

fn gitlab_remotes(bytes: &[u8]) -> Vec<String> {
    let mut names: Vec<_> = String::from_utf8_lossy(bytes)
        .lines()
        .filter_map(|line| crate::projects::gitlab_remote_url(line.split_whitespace().nth(1)?))
        .filter_map(|url| url.strip_prefix("https://gitlab.com/").map(str::to_owned))
        .filter(|name| gitlab_slug(name))
        .collect();
    names.sort();
    names.dedup();
    names
}

#[tauri::command]
pub async fn gitlab_repositories(directory: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let names = gitlab_remotes(&git::run(&directory, &["remote", "-v"])?);
        if names.is_empty() {
            return Err("此项目没有 gitlab.com 远程仓库。".into());
        }
        Ok(names)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn glab(directory: &str, path: &str) -> Result<Value, String> {
    let mut command = Command::new("glab");
    // Never pass a remote-supplied hostname or invoke a shell. glab owns the login.
    // 不传入远程提供的主机名，也不通过 Shell 执行。登录由 glab 管理。
    command
        .current_dir(directory)
        .args(["api", "--hostname", "gitlab.com", "--method", "GET", path])
        .env("GITLAB_HOST", "gitlab.com")
        .env("GLAB_PROMPT_DISABLED", "1")
        .env("GLAB_PAGER", "cat")
        .env_remove("GITLAB_REPO")
        .env_remove("GITLAB_API_HOST")
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .stdout(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let bytes = git::run_command(command)
        .map_err(|_| "无法读取 GitLab，请检查 glab 安装、登录、网络和项目权限。".to_owned())?;
    if bytes.len() > 2 * 1024 * 1024 {
        return Err("GitLab 响应超过 2 MiB，请在浏览器中查看。".into());
    }
    serde_json::from_slice(&bytes).map_err(|_| "无法解析 GitLab 响应。".into())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    repository: String,
    kind: String,
    number: Option<u64>,
    state: Option<String>,
    query: Option<String>,
    limit: Option<usize>,
    diff: Option<bool>,
}
fn id(field: &Value) -> Result<u64, String> {
    field
        .as_u64()
        .filter(|n| *n > 0 && *n <= 9_007_199_254_740_991)
        .ok_or_else(|| "编号无效。".to_owned())
}
fn array(value: &Value) -> Result<&[Value], String> {
    value
        .as_array()
        .map(Vec::as_slice)
        .ok_or_else(|| "远程仓库响应格式无效。".to_owned())
}
fn list_path(req: &Request, base: &str, page: usize, count: usize) -> Result<String, String> {
    let state = match req.state.as_deref().unwrap_or("open") {
        "open" => "opened",
        "closed" => "closed",
        "all" => "all",
        _ => return Err("状态无效。".into()),
    };
    let mut path =
        format!("{base}?state={state}&scope=all&order_by=updated_at&per_page={count}&page={page}");
    if let Some(query) = req.query.as_deref().filter(|q| !q.trim().is_empty()) {
        if query.len() > 500 {
            return Err("搜索内容过长。".into());
        }
        let mut url = tauri::Url::parse("https://gitlab.com/").map_err(|e| e.to_string())?;
        url.query_pairs_mut().append_pair("search", query);
        path.push('&');
        path.push_str(url.query().unwrap_or_default());
    }
    Ok(path)
}
fn item(repo: &str, resource: &str, v: &Value) -> Result<Value, String> {
    let n = id(&v["iid"])?;
    let state = match v["state"].as_str().unwrap_or_default() {
        "opened" => "open",
        s => s,
    };
    let mut result = json!({
        "number":n,"title":v["title"],"url":format!("https://gitlab.com/{repo}/-/{resource}/{n}"),
        "state":state,"author":{"login":v["author"]["username"]},
        "labels":v["labels"].as_array().into_iter().flatten().map(|s|json!({"name":s})).collect::<Vec<_>>(),
        "body":v["description"],"updatedAt":v["updated_at"],
    });
    if resource == "merge_requests" {
        result["headRefName"] = v["source_branch"].clone();
        result["baseRefName"] = v["target_branch"].clone();
        result["mergeable"] = json!(match v["detailed_merge_status"].as_str() {
            Some("mergeable") => "MERGEABLE",
            Some("conflict") => "CONFLICTING",
            _ => "UNKNOWN",
        });
        if let Some(status) = v["head_pipeline"]["status"].as_str() {
            result["statusCheckRollup"] = json!([{"name":"GitLab CI","status":status}]);
        }
    }
    Ok(result)
}

fn read_gitlab(directory: &str, req: &Request) -> Result<Value, String> {
    if !gitlab_slug(&req.repository) {
        return Err("仓库无效。".into());
    }
    let resource = match req.kind.as_str() {
        "issue" => "issues",
        "pr" => "merge_requests",
        _ => return Err("仓库或条目类型无效。".into()),
    };
    let base = format!("projects/{}/{resource}", req.repository.replace('/', "%2F"));
    if let Some(n) = req.number {
        if n == 0 {
            return Err("编号无效。".into());
        }
        let path = format!("{base}/{n}");
        if req.diff == Some(true) && resource == "merge_requests" {
            let diffs = glab(directory, &format!("{path}/diffs?per_page=100"))?;
            let mut text = String::new();
            let mut limited = array(&diffs)?.len() == 100;
            for file in array(&diffs)? {
                let old = file["old_path"].as_str().unwrap_or_default();
                let new = file["new_path"].as_str().unwrap_or_default();
                limited |= file["too_large"] == true || file["collapsed"] == true;
                let diff = file["diff"].as_str().unwrap_or_default();
                text.push_str(&format!("--- a/{old}\n+++ b/{new}\n{diff}\n"));
            }
            return Ok(json!({"text":text,"limited":limited}));
        }
        let details = glab(directory, &path)?;
        let mut result = item(&req.repository, resource, &details)?;
        let notes = glab(directory, &format!("{path}/notes?sort=desc&per_page=100"))?;
        result["comments"]=Value::Array(array(&notes)?.iter().rev().filter(|note|note["system"]!=true).map(|note|json!({
            "id":note["id"], "author":{"login":note["author"]["username"]},"body":note["body"]
        })).collect());
        result["limited"] = json!(array(&notes)?.len() == 100);
        return Ok(result);
    }
    let limit = req.limit.unwrap_or(50).clamp(1, 500);
    let count = limit.min(100);
    let mut results = Vec::new();
    for page in 1..=limit.div_ceil(count) {
        let batch = glab(directory, &list_path(req, &base, page, count)?)?;
        for entry in array(&batch)?.iter().take(limit - results.len()) {
            results.push(item(&req.repository, resource, entry)?);
        }
        if array(&batch)?.len() < count {
            break;
        }
    }
    Ok(Value::Array(results))
}

#[tauri::command]
pub async fn gitlab_read(directory: String, request: Request) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || read_gitlab(&directory, &request))
        .await
        .map_err(|e| e.to_string())?
}

fn status(value: &Value) -> &Value {
    if value["conclusion"].as_str().is_some_and(|s| !s.is_empty()) {
        &value["conclusion"]
    } else {
        &value["status"]
    }
}
fn run_summary(repo: &str, value: &Value, gitlab: bool) -> Result<Value, String> {
    let number = id(&value[if gitlab { "id" } else { "databaseId" }])?;
    let url = if gitlab {
        format!("https://gitlab.com/{repo}/-/pipelines/{number}")
    } else {
        format!("https://github.com/{repo}/actions/runs/{number}")
    };
    let name = if gitlab {
        value["name"].as_str().unwrap_or("GitLab CI")
    } else {
        value["workflowName"].as_str().unwrap_or("GitHub Actions")
    };
    Ok(json!({
        "number":number,"title":name,"url":url,"status":status(value),
        "branch":value[if gitlab{"ref"}else{"headBranch"}],
        "sha":value[if gitlab{"sha"}else{"headSha"}],
        "updated":value[if gitlab{"updated_at"}else{"updatedAt"}],
        "event":value[if gitlab{"source"}else{"event"}],
        "message":value["displayTitle"],
    }))
}

fn read_runs(
    directory: &str,
    repo: &str,
    gitlab: bool,
    number: Option<u64>,
) -> Result<Value, String> {
    if number == Some(0)
        || if gitlab {
            !gitlab_slug(repo)
        } else {
            !github::slug(repo)
        }
    {
        return Err("仓库无效。".into());
    }
    if let Some(n) = number {
        let jobs = if gitlab {
            glab(
                directory,
                &format!(
                    "projects/{}/pipelines/{n}/jobs?per_page=100",
                    repo.replace('/', "%2F")
                ),
            )?
        } else {
            let mut view = github::gh_json(
                directory,
                &[
                    "run",
                    "view",
                    &n.to_string(),
                    "--repo",
                    repo,
                    "--json",
                    "jobs",
                ],
            )?;
            view["jobs"].take()
        };
        let mut result = Vec::new();
        for job in array(&jobs)?.iter().take(100) {
            let job_id = id(&job[if gitlab { "id" } else { "databaseId" }])?;
            let url = if gitlab {
                format!("https://gitlab.com/{repo}/-/jobs/{job_id}")
            } else {
                format!("https://github.com/{repo}/actions/runs/{n}/job/{job_id}")
            };
            result.push(json!({
                "title":job["name"],"status":status(job),"url":url,
                "start":job[if gitlab{"started_at"}else{"startedAt"}],
                "end":job[if gitlab{"finished_at"}else{"completedAt"}]
            }));
        }
        return Ok(Value::Array(result));
    }
    let runs = if gitlab {
        glab(
            directory,
            &format!(
                "projects/{}/pipelines?per_page=50",
                repo.replace('/', "%2F")
            ),
        )?
    } else {
        github::gh_json(directory,&["run","list","--repo",repo,"--limit","50","--json","databaseId,workflowName,displayTitle,event,headBranch,headSha,updatedAt,status,conclusion"])?
    };
    array(&runs)?
        .iter()
        .map(|run| run_summary(repo, run, gitlab))
        .collect::<Result<Vec<_>, _>>()
        .map(Value::Array)
}
#[tauri::command]
pub async fn hosting_runs(
    directory: String,
    repository: String,
    gitlab: bool,
    number: Option<u64>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || read_runs(&directory, &repository, gitlab, number))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_gitlab_com_namespaces_are_sent_to_glab() {
        let remotes=gitlab_remotes(b"origin\tgit@gitlab.com:team/sub/repo.git (fetch)\norigin\thttps://gitlab.com/team/sub/repo.git (push)\nother\thttps://gitlab.com.invalid/team/repo.git (fetch)\nprivate\tssh://git@local.gitlab.net/group/repo.git (fetch)\n");
        assert_eq!(remotes, ["team/sub/repo"]);
        for slug in [
            "team",
            "..",
            "/b",
            "a/b/",
            "-o/repo",
            "a/..",
            "a/-b",
            "a/b?private_token=x",
            "a/b%2F..",
            "https://gitlab.com/a/b",
        ] {
            assert!(!gitlab_slug(slug), "{slug}");
        }
    }
    #[test]
    fn query_cannot_add_parameters_or_change_hosts() {
        let req: Request =
            serde_json::from_value(json!({"repository":"a/b","kind":"pr","query":"A&B=# 变更"}))
                .unwrap();
        let path = list_path(&req, "projects/a%2Fb/merge_requests", 2, 50).unwrap();
        assert!(
            path.ends_with("&search=A%26B%3D%23+%E5%8F%98%E6%9B%B4"),
            "{path}"
        );
        assert!(read_runs("", "x/--help", false, None).is_err());
        assert!(read_runs("", "a/b", true, Some(0)).is_err());
    }
    #[test]
    fn links_come_from_validated_ids_and_repo_instead_of_remote_payloads() {
        let mr=item("a/b/sub","merge_requests",&json!({"iid":52,"title":"test","web_url":"file:///example","source_branch":"feat","target_branch":"release","state":"opened","detailed_merge_status":"conflict","head_pipeline":{"status":"running"},"labels":["one"]})).unwrap();
        assert_eq!(mr["state"], "open");
        assert_eq!(mr["url"], "https://gitlab.com/a/b/sub/-/merge_requests/52");
        assert_eq!(mr["headRefName"], "feat");
        assert_eq!(mr["mergeable"], "CONFLICTING");
        assert_eq!(mr["statusCheckRollup"][0]["status"], "running");
        let gh = run_summary(
            "a/b",
            &json!({"databaseId":157,"status":"completed","conclusion":"success"}),
            false,
        )
        .unwrap();
        assert_eq!(gh["status"], "success");
        assert_eq!(gh["url"], "https://github.com/a/b/actions/runs/157");
        assert!(run_summary("a/b", &json!({"id":-1}), true).is_err());
    }
}
