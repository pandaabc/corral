use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    pub id: u32,
    pub name: String,
    pub group: String,
    pub status: String,
    pub health: String,
    pub elapsed: String,
    pub elapsed_seconds: u64,
    pub cost: String,
    pub tokens: String,
    pub activity: String,
    pub progress: Option<u32>,
    pub harness: String,
    pub started_at: String,
    pub tool_calls: u32,
    pub last_event: String,
}

pub struct AgentStore(pub Mutex<HashMap<u32, Agent>>);

fn seed_agents() -> HashMap<u32, Agent> {
    let agents = vec![
        Agent {
            id: 1,
            name: "Daily Market Snapshot".into(),
            group: "Finance".into(),
            status: "running".into(),
            health: "healthy".into(),
            elapsed: "2h 15m".into(),
            elapsed_seconds: 8100,
            cost: "$1.20".into(),
            tokens: "48.2k".into(),
            activity: "Analyzing NASDAQ tech sector earnings...".into(),
            progress: Some(62),
            harness: "claude_code_agent_farm".into(),
            started_at: "10:45 AM".into(),
            tool_calls: 34,
            last_event: "Tool call: fetch_earnings_data(AAPL)".into(),
        },
        Agent {
            id: 2,
            name: "Stock Price Monitor".into(),
            group: "Finance".into(),
            status: "running".into(),
            health: "attention".into(),
            elapsed: "6h 42m".into(),
            elapsed_seconds: 24120,
            cost: "$4.50".into(),
            tokens: "182.7k".into(),
            activity: "Monitoring 47 tickers \u{2014} 3 alerts triggered".into(),
            progress: None,
            harness: "claude_code_agent_farm".into(),
            started_at: "6:18 AM".into(),
            tool_calls: 291,
            last_event: "Drift detected: agent discussing crypto markets (out of scope)".into(),
        },
        Agent {
            id: 3,
            name: "Research: AI Patent Landscape".into(),
            group: "Research".into(),
            status: "running".into(),
            health: "healthy".into(),
            elapsed: "45m".into(),
            elapsed_seconds: 2700,
            cost: "$0.80".into(),
            tokens: "31.4k".into(),
            activity: "Reviewing patent filing #2847 of 3200...".into(),
            progress: Some(89),
            harness: "tmux/subprocess".into(),
            started_at: "12:15 PM".into(),
            tool_calls: 127,
            last_event: "Processing USPTO filing US2026/0284700".into(),
        },
        Agent {
            id: 4,
            name: "Weekly Report Generator".into(),
            group: "DevOps".into(),
            status: "completed".into(),
            health: "healthy".into(),
            elapsed: "0h 12m".into(),
            elapsed_seconds: 720,
            cost: "$0.30".into(),
            tokens: "12.1k".into(),
            activity: "Report saved to ~/Documents/weekly-report.md".into(),
            progress: Some(100),
            harness: "claude_code_agent_farm".into(),
            started_at: "12:48 PM".into(),
            tool_calls: 8,
            last_event: "Output written: weekly-report.md (4.2 KB)".into(),
        },
        Agent {
            id: 5,
            name: "Code Review Bot".into(),
            group: "DevOps".into(),
            status: "errored".into(),
            health: "errored".into(),
            elapsed: "1h 03m".into(),
            elapsed_seconds: 3780,
            cost: "$2.10".into(),
            tokens: "86.3k".into(),
            activity: "Error: GitHub API rate limit exceeded".into(),
            progress: Some(41),
            harness: "tmux/subprocess".into(),
            started_at: "11:57 AM".into(),
            tool_calls: 53,
            last_event: "HTTP 429 \u{2014} Rate limit will reset at 1:57 PM".into(),
        },
    ];
    agents.into_iter().map(|a| (a.id, a)).collect()
}

#[tauri::command]
fn list_agents(store: State<'_, AgentStore>) -> Vec<Agent> {
    let map = store.0.lock().unwrap();
    let mut agents: Vec<Agent> = map.values().cloned().collect();
    agents.sort_by_key(|a| a.id);
    agents
}

#[tauri::command]
fn stop_agent(id: u32, store: State<'_, AgentStore>) -> Result<(), String> {
    let mut map = store.0.lock().map_err(|e| e.to_string())?;
    let agent = map
        .get_mut(&id)
        .ok_or_else(|| format!("Agent {id} not found"))?;
    if agent.status == "running" {
        agent.status = "stopped".into();
        agent.activity = "Stopped by user".into();
        agent.last_event = "Manually stopped".into();
    }
    Ok(())
}

#[tauri::command]
fn restart_agent(id: u32, store: State<'_, AgentStore>) -> Result<(), String> {
    let mut map = store.0.lock().map_err(|e| e.to_string())?;
    let agent = map
        .get_mut(&id)
        .ok_or_else(|| format!("Agent {id} not found"))?;
    agent.status = "running".into();
    agent.health = "healthy".into();
    agent.activity = "Restarting...".into();
    agent.last_event = "Manually restarted".into();
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AgentStore(Mutex::new(seed_agents())))
        .invoke_handler(tauri::generate_handler![list_agents, stop_agent, restart_agent])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
