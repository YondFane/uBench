use anyhow::{bail, Result};
use std::collections::HashMap;
use std::sync::Arc;
use utermd_local::daemon::{Client, Operation, Reply, SessionSpec, TaskSession};
use utermd_local::frontend::{manager_command, project, root, script_arguments, ProjectInfo};
use utermd_local::tasks::{Launch, Step, TaskInfo};

#[tauri::command]
pub async fn frontend_project(directory: String) -> Result<ProjectInfo, String> {
    tauri::async_runtime::spawn_blocking(move || project(&root(&directory)?))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn frontend_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<crate::sessions::Sessions>>,
    directory: String,
    manager: String,
    script: Option<String>,
    arguments: Vec<String>,
    mut environment: HashMap<String, String>,
) -> Result<TaskSession, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<TaskSession> {
        let root = root(&directory)?;
        let info = project(&root)?;
        if script.is_none() && !environment.is_empty() {
            bail!("FRONTEND_SCRIPT_INVALID");
        }
        let (program, mut args) = manager_command(&manager, &mut environment)?;
        args.extend(script_arguments(
            &manager,
            script.as_deref(),
            &info.scripts,
            &arguments,
        )?);
        let name = script.clone().unwrap_or_else(|| "install".into());
        let launch = Launch {
            root: root.clone(),
            steps: vec![Step {
                program,
                arguments: args,
                directory: root.clone(),
                environment,
                label: format!("{manager} {name}"),
                jar_directory: None,
            }],
        };
        launch.validate()?;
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
pub async fn project_run_capabilities(
    directory: String,
) -> Result<utermd_local::project_kind::RunCapabilities, String> {
    tauri::async_runtime::spawn_blocking(move || {
        utermd_local::project_kind::detect(std::path::Path::new(&directory))
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}
