mod packages;

use anyhow::{bail, Result};
use std::collections::HashMap;
use std::sync::Arc;
use utermd_local::daemon::{Client, Operation, Reply, SessionSpec, TaskSession};
use utermd_local::frontend::{
    manager_command, node_tools, project_with_node, script_arguments, NodeTools, ProjectInfo,
};
use utermd_local::tasks::{Launch, Step, TaskInfo};

#[tauri::command]
pub async fn frontend_tools(node: Option<String>) -> Result<NodeTools, String> {
    tauri::async_runtime::spawn_blocking(move || node_tools(node.as_deref()))
        .await
        .map_err(|err| err.to_string())?
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn frontend_project(
    directory: String,
    working_directory: Option<String>,
    node: Option<String>,
) -> Result<ProjectInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (base, root) = packages::resolve(&directory, working_directory.as_deref())?;
        project_with_node(&base, &root, node.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}
fn build_launch(
    directory: &str,
    working_directory: Option<&str>,
    node: Option<&str>,
    manager: &str,
    script: Option<&str>,
    arguments: &[String],
    mut environment: HashMap<String, String>,
) -> Result<Launch> {
    let (base, root) = packages::resolve(directory, working_directory)?;
    let info = project_with_node(&base, &root, node)?;
    if script.is_none() && !environment.is_empty() {
        bail!("FRONTEND_SCRIPT_INVALID");
    }
    let script_args = script_arguments(manager, script, &info.scripts, arguments)?;
    let (program, mut args) = manager_command(manager, &mut environment, node)?;
    args.extend(script_args);
    let name = script.unwrap_or("install");
    let launch = Launch {
        root: root.clone(),
        steps: vec![Step {
            program,
            arguments: args,
            directory: root,
            environment,
            label: format!("{manager} {name}"),
            jar_directory: None,
        }],
    };
    launch.validate()?;
    Ok(launch)
}

#[tauri::command]
pub async fn frontend_check_launch(
    directory: String,
    working_directory: Option<String>,
    node: Option<String>,
    manager: String,
    script: Option<String>,
    arguments: Vec<String>,
    environment: HashMap<String, String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        build_launch(
            &directory,
            working_directory.as_deref(),
            node.as_deref(),
            &manager,
            script.as_deref(),
            &arguments,
            environment,
        )
        .map(drop)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn frontend_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<crate::sessions::Sessions>>,
    directory: String,
    working_directory: Option<String>,
    node: Option<String>,
    manager: String,
    script: Option<String>,
    arguments: Vec<String>,
    environment: HashMap<String, String>,
) -> Result<TaskSession, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<TaskSession> {
        let launch = build_launch(
            &directory,
            working_directory.as_deref(),
            node.as_deref(),
            &manager,
            script.as_deref(),
            &arguments,
            environment,
        )?;
        let root = launch.root.clone();
        let name = script.clone().unwrap_or_else(|| "install".into());
        let client = crate::sessions::local_client(&app, &state).map_err(anyhow::Error::msg)?;
        client.require_task_support()?;
        client.require_task_output_support()?;
        let spec = SessionSpec {
            id: uuid::Uuid::new_v4().to_string(),
            directory: root.clone(),
            shell: "default".into(),
            agent: None,
            ssh: None,
        };
        let task = TaskInfo {
            root,
            name: name.clone(),
            action: if script.is_some() {
                format!("frontend:run|{name}")
            } else {
                "frontend:install".into()
            },
            created: chrono::Utc::now().timestamp_millis() as u64,
        };
        let Reply::Opened { generation } = client.request(Operation::OpenTask {
            spec: spec.clone(),
            task: task.clone(),
            launch,
            rows: 30,
            cols: 100,
        })?
        else {
            bail!("FRONTEND_START_FAILED");
        };
        Ok(TaskSession {
            spec,
            generation,
            task,
            process_id: None,
            running: true,
            code: None,
        })
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn project_task_list(app: tauri::AppHandle) -> Result<Vec<TaskSession>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = crate::sessions::local_root(&app)?;
        if !path.join("endpoint.json").exists() {
            return Ok(vec![]);
        }
        let client = Client::connect(&path).map_err(|e| e.to_string())?;
        match client
            .request(Operation::TaskSnapshot)
            .map_err(|e| e.to_string())?
        {
            Reply::Tasks(tasks) => Ok(tasks),
            _ => Err("FRONTEND_START_FAILED".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn project_task_resources(
    app: tauri::AppHandle,
) -> Result<HashMap<String, utermd_local::resources::Usage>, String> {
    let tasks = project_task_list(app).await?;
    tauri::async_runtime::spawn_blocking(move || utermd_local::resources::task_usage(&tasks))
        .await
        .map_err(|err| err.to_string())?
        .map_err(|err| err.to_string())
}

#[derive(serde::Serialize)]
pub struct RunCapabilities {
    #[serde(flatten)]
    languages: utermd_local::project_kind::RunCapabilities,
    frontend_packages: packages::Packages,
}

fn detect(directory: &str) -> Result<RunCapabilities> {
    let base = utermd_local::frontend::root(directory)?;
    let mut languages = utermd_local::project_kind::detect(&base)?;
    let frontend_packages = packages::scan(&base)?;
    languages.frontend = !frontend_packages.directories.is_empty();
    Ok(RunCapabilities {
        languages,
        frontend_packages,
    })
}

#[tauri::command]
pub async fn project_run_capabilities(directory: String) -> Result<RunCapabilities, String> {
    tauri::async_runtime::spawn_blocking(move || detect(&directory))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn restart_check_rejects_a_script_removed_from_the_package() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("package.json"),
            r#"{"name":"site","scripts":{"other":"node index.js"}}"#,
        )
        .unwrap();
        let error = frontend_check_launch(
            dir.path().to_string_lossy().into_owned(),
            Some(".".into()),
            None,
            "npm".into(),
            Some("dev".into()),
            Vec::new(),
            HashMap::new(),
        )
        .await
        .unwrap_err();
        assert!(error.contains("FRONTEND_SCRIPT_INVALID"), "{error}");
    }
}
