use super::{
    background,
    jobs::{execute, safe_command, Jobs, Ticket},
    Result,
};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};
use tauri::Manager;

#[derive(Deserialize, Default, Clone, PartialEq, Eq, Debug)]
#[serde(default, deny_unknown_fields)]
pub(super) struct Options {
    pub(super) model: String,
    pub(super) effort: String,
    pub(super) fast: Option<bool>,
}

pub(super) fn valid_model(name: &str) -> bool {
    name.len() <= 128
        && name
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-:/".contains(&b))
}

fn valid_effort(level: &str) -> bool {
    matches!(
        level,
        "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra"
    )
}

pub(super) fn configure(args: &mut Vec<String>, options: &Options) -> Result<()> {
    if !options.model.is_empty() {
        if !valid_model(&options.model) {
            return Err("请检查 Codex 模型名称。".into());
        }
        args.extend(["--model".into(), options.model.clone()]);
    }
    if !options.effort.is_empty() {
        if !valid_effort(&options.effort) {
            return Err("请检查 Codex 推理强度。".into());
        }
        args.extend([
            "-c".into(),
            format!("model_reasoning_effort={}", options.effort),
        ]);
    }
    if let Some(fast) = options.fast {
        args.extend([
            "-c".into(),
            if fast {
                r#"service_tier="fast""#
            } else {
                r#"service_tier="default""#
            }
            .into(),
        ]);
    }
    Ok(())
}

#[derive(Serialize, Deserialize)]
struct Model {
    slug: String,
    #[serde(default, skip_serializing)]
    visibility: String,
    #[serde(
        default,
        rename(deserialize = "display_name"),
        skip_serializing_if = "String::is_empty"
    )]
    name: String,
    #[serde(
        default,
        rename(deserialize = "default_reasoning_level"),
        skip_serializing_if = "String::is_empty"
    )]
    default_effort: String,
    #[serde(default, skip_serializing)]
    additional_speed_tiers: Vec<String>,
    #[serde(default, skip_serializing)]
    service_tiers: Vec<serde_json::Value>,
    #[serde(
        default,
        skip_deserializing,
        skip_serializing_if = "std::ops::Not::not"
    )]
    fast: bool,
    #[serde(default, rename(deserialize = "supported_reasoning_levels"))]
    efforts: Vec<Level>,
}
#[derive(Serialize, Deserialize)]
struct Level {
    effort: String,
}
#[derive(Deserialize)]
struct Response {
    models: Vec<Model>,
}
#[derive(Serialize)]
pub(crate) struct Catalog {
    models: Vec<Model>,
    warning: Option<&'static str>,
}

// Only return bounded model identifiers. A catalog may contain large instructions or private data.
// 仅返回限制长度的模型标识。模型目录可能包含大量指令或私有数据。
fn parse_catalog(json: &str, stderr: &str) -> Catalog {
    let mut models = serde_json::from_str::<Response>(json)
        .map(|r| r.models)
        .unwrap_or_default();
    models.retain(|m| valid_model(&m.slug) && m.visibility != "hide");
    models.truncate(512);
    for model in &mut models {
        model.efforts.retain(|level| valid_effort(&level.effort));
        model.efforts.truncate(8);
        if model.name.len() > 128 || model.name.chars().any(char::is_control) {
            model.name.clear();
        }
        if !valid_effort(&model.default_effort) {
            model.default_effort.clear();
        }
        model.fast = model.additional_speed_tiers.iter().any(|s| s == "fast")
            || model
                .service_tiers
                .iter()
                .any(|s| s["id"] == "priority" || s["id"] == "fast");
    }
    let err = stderr.to_ascii_lowercase();
    let warning = if err.contains("timed out") || err.contains("timeout") {
        Some("timeout")
    } else if err.contains("unauthorized") || err.contains("401") || err.contains("not logged in") {
        Some("auth")
    } else if err.contains("failed to refresh available models")
        || err.contains("connection refused")
    {
        Some("network")
    } else if models.is_empty() {
        Some("unavailable")
    } else {
        None
    };
    Catalog { models, warning }
}

fn probe(config: &Path, ticket: &Ticket) -> Result<Catalog> {
    let (exe, mut args) =
        utermd_local::agents::resolve(config, "codex").map_err(|e| e.to_string())?;
    args.extend(["debug".into(), "models".into()]);
    let scratch = tempfile::tempdir().map_err(|e| e.to_string())?;
    if let Ok(models) = super::jobs::server::catalog(config, scratch.path(), ticket) {
        if !models.is_empty() {
            return Ok(parse_catalog(
                &serde_json::json!({"models":models}).to_string(),
                "",
            ));
        }
    }
    if ticket.cancelled() {
        return Err("已取消任务。".into());
    }
    let mut cmd = safe_command(&exe, &args)?;
    // Even bundled catalogs exceed the terminal tail. No prompt or project files are needed.
    // 内置目录也可能超过终端保留上限。检查不需要提示词或项目文件。
    let mut json = String::new();
    let mut overflow = false;
    let result = execute(
        ticket,
        cmd.current_dir(scratch.path()),
        vec![],
        Duration::from_secs(12),
        |frame| {
            if frame.stream == "stdout" && !overflow {
                overflow = json.len() + frame.text.len() > 8 * 1024 * 1024;
                if !overflow {
                    json.push_str(&frame.text);
                }
            }
        },
    )?;
    if ticket.cancelled() {
        return Err("已取消任务。".into());
    }
    if result.timed_out {
        return Ok(Catalog {
            models: vec![],
            warning: Some("timeout"),
        });
    }
    Ok(parse_catalog(
        if result.success && !overflow {
            &json
        } else {
            ""
        },
        &result.stderr,
    ))
}

#[tauri::command]
pub(crate) async fn workbench_codex_models(
    app: tauri::AppHandle,
    state: tauri::State<'_, Jobs>,
    id: String,
    task: Option<String>,
) -> Result<Catalog> {
    let ticket = state.reserve(&id, task.as_deref())?;
    let config = app.path().app_data_dir().map_err(|e| e.to_string())?;
    background(move || probe(&config, &ticket)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_options_are_arguments_and_reject_flags_or_extra_config() {
        let mut args = vec!["exec".into()];
        configure(&mut args, &Options::default()).unwrap();
        assert_eq!(args, ["exec"]);
        configure(
            &mut args,
            &Options {
                fast: None,
                model: "vendor/model-1.2".into(),
                effort: "max".into(),
            },
        )
        .unwrap();
        assert_eq!(
            args,
            [
                "exec",
                "--model",
                "vendor/model-1.2",
                "-c",
                "model_reasoning_effort=max"
            ]
        );
        for (model, effort) in [
            ("--help", ""),
            ("x & y", ""),
            ("x", "high\nsandbox_mode=other"),
            ("", "invalid"),
        ] {
            assert!(configure(
                &mut vec![],
                &Options {
                    fast: None,
                    model: model.into(),
                    effort: effort.into()
                }
            )
            .is_err());
        }
    }

    #[test]
    fn picker_exposes_supported_speed_and_bounded_display_names() {
        let list = parse_catalog(
            r#"{"models":[{"slug":"sample","display_name":"Sample Model","service_tiers":[{"id":"priority","description":"internal"}]},{"slug":"hidden","visibility":"hide"}]}"#,
            "",
        );
        let json = serde_json::to_value(list).unwrap();
        assert_eq!(json["models"][0]["fast"], true);
        assert_eq!(json["models"][0]["name"], "Sample Model");
        assert_eq!(json["models"].as_array().unwrap().len(), 1);
        assert!(!json.to_string().contains("internal"));
    }

    #[test]
    fn catalog_exposes_only_safe_fields_and_separates_refresh_warnings() {
        let json = r#"{"models":[{"slug":"sample","instructions":"hidden","supported_reasoning_levels":[{"effort":"max","description":"hidden"},{"effort":"other"}]},{"slug":"--flag"}]}"#;
        let data = parse_catalog(
            json,
            "failed to refresh available models: request timed out",
        );
        assert_eq!(
            serde_json::to_value(data).unwrap(),
            serde_json::json!({"models":[{"slug":"sample","efforts":[{"effort":"max"}]}],"warning":"timeout"})
        );
        assert_eq!(
            parse_catalog("invalid", "401 Unauthorized").warning,
            Some("auth")
        );
        assert_eq!(parse_catalog("invalid", "").warning, Some("unavailable"));
        assert!(parse_catalog(json, "").warning.is_none());
    }
}

fn agent_models(config: &Path, ticket: &Ticket, agent: &str) -> Result<Vec<String>> {
    let mut list = Vec::new();
    let mut add = |name: &str| {
        if list.len() < 512 && valid_model(name) && !list.iter().any(|v| v == name) {
            list.push(name.to_owned())
        }
    };
    match agent {
        "claude" | "gemini" => {
            let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
            let key = if agent == "claude" {
                "ANTHROPIC_MODEL"
            } else {
                "GEMINI_MODEL"
            };
            if let Ok(value) = std::env::var(key) {
                add(&value)
            }
            if let Some(root) = home {
                let path = Path::new(&root).join(format!(".{agent}/settings.json"));
                if let Ok(bytes) = crate::files::read_bytes(&path, 512 * 1024) {
                    if let Ok(settings) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                        for entry in [
                            &settings["model"],
                            &settings["model"]["name"],
                            &settings["env"][key],
                        ] {
                            if let Some(m) = entry.as_str() {
                                add(m)
                            }
                        }
                    }
                }
            }
            if agent == "claude" {
                for name in ["sonnet", "opus", "haiku"] {
                    add(name)
                }
            } else {
                add("auto")
            }
        }
        "opencode" | "pi" => {
            let (exe, mut args) =
                utermd_local::agents::resolve(config, agent).map_err(|e| e.to_string())?;
            args.push(
                if agent == "pi" {
                    "--list-models"
                } else {
                    "models"
                }
                .into(),
            );
            let scratch = tempfile::tempdir().map_err(|e| e.to_string())?;
            let mut cmd = safe_command(&exe, &args)?;
            let result = execute(
                ticket,
                cmd.current_dir(scratch.path()),
                vec![],
                Duration::from_secs(10),
                |_| {},
            )?;
            if result.timed_out || !result.success {
                return Err("模型列表暂不可用，请输入完整模型名称。".into());
            }
            for line in result.stdout.lines() {
                let mut words = line.split_whitespace();
                if let Some(first) = words.next() {
                    if agent == "pi" {
                        if let Some(model) = words.next().filter(|_| {
                            !first.eq_ignore_ascii_case("provider") && valid_model(first)
                        }) {
                            add(&format!("{first}/{model}"))
                        }
                    } else if first.contains('/') && words.next().is_none() {
                        add(first)
                    }
                }
            }
        }
        _ => return Err("请检查模型名称。".into()),
    }
    Ok(list)
}

#[tauri::command]
pub(crate) async fn workbench_agent_models(
    app: tauri::AppHandle,
    state: tauri::State<'_, Jobs>,
    id: String,
    agent: String,
) -> Result<Vec<String>> {
    let ticket = state.reserve(&id, None)?;
    let config = app.path().app_data_dir().map_err(|e| e.to_string())?;
    background(move || agent_models(&config, &ticket, &agent)).await
}
