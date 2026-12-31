//! harness2-rs — Rust rewrite of google-research/harness2 (core method + local demo).

use harness2_rs::demo;
use harness2_rs::json::Json;

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn print_help() {
    println!(
        r#"harness2-rs {VERSION} — Rust rewrite of Harness^2: recursive agent harnessing for an open world

用法:
  harness2-rs demo [--output <DIR>] [--k <K>] [--mode both|parallel|sequential]
                                        本地确定性演示：真实递归 + 经验库流程，无需模型凭据
  harness2-rs info                      打印已实现模块与上游对应关系
  harness2-rs version                   版本
  harness2-rs --help                    帮助

demo 选项:
  --output <DIR>   输出目录（默认 runs/demo）
  --k <K>          task-level 递归预算（默认 2）
  --mode <MODE>    both（默认）| parallel(agg) | sequential(seq)

说明:
  重写自 google-research/harness2（Apache-2.0）。已迁移 core：tree / spec / prompts /
  context / ledger / library / runmark / proposer / recursion / selection / schedule /
  demo 适配器与 CLI。模型驱动的 benchmark 适配器（JobBench/LAB/WorkBuddy）与 OpenCode/
  Codex executor 仍在上游 Python 侧，见 harness2/ 目录。"#
    );
}

fn print_info() {
    let mut o = Json::obj();
    o.set("name", Json::str("harness2-rs"));
    o.set("version", Json::str(VERSION));
    o.set("upstream", Json::str("google-research/harness2 (Apache-2.0)"));
    o.set(
        "modules",
        Json::Arr(
            [
                ("tree", "core/tree.py — c1..c8 组件树 read/validate/write/diff/autotrigger/diversity"),
                ("spec", "core/spec.py — BenchSpec/BenchPrompts/ChannelSpec/RunView/traits"),
                ("prompts", "core/prompts.py — propose/aggregate/compose_round/select/experience"),
                ("context", "core/context.py — 证据树 build/layout/mission/leak 守卫"),
                ("ledger", "core/ledger.py — R=4k/P=3k 预算账本与断言"),
                ("library", "core/library.py — 经验库 add/retain/rebuild_index"),
                ("runmark", "core/runmark.py — fingerprint/inputs_fingerprint/mark_complete"),
                ("proposer", "core/proposer.py — Reply/ProposerError/CliProposer"),
                ("recursion", "core/recursion.py — run_parallel/run_sequential（Propose-Probe-Compose）"),
                ("selection", "core/selection.py — 匿名候选/选择/反思/trivial_selection"),
                ("schedule", "core/schedule.py — namespace/stream_order/run_task/run_domain"),
                ("demo", "demo.py + cli/demo.py — DemoAdapter + DemoProposer 本地确定性演示"),
            ]
            .iter()
            .map(|(k, v)| {
                let mut m = Json::obj();
                m.set("module", Json::str(*k));
                m.set("source", Json::str(*v));
                m
            })
            .collect(),
        ),
    );
    println!("{}", o.to_string_pretty());
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || args[0] == "--help" || args[0] == "-h" {
        print_help();
        return;
    }
    match args[0].as_str() {
        "version" | "--version" | "-V" => {
            println!("harness2-rs {VERSION}");
        }
        "info" => print_info(),
        "demo" => {
            let mut output = "runs/demo".to_string();
            let mut k: usize = 2;
            let mut mode = "both".to_string();
            let mut i = 1;
            while i < args.len() {
                match args[i].as_str() {
                    "--output" => {
                        i += 1;
                        if let Some(v) = args.get(i) {
                            output = v.clone();
                        }
                    }
                    "--k" => {
                        i += 1;
                        match args.get(i).and_then(|v| v.parse::<usize>().ok()) {
                            Some(v) => k = v,
                            None => {
                                eprintln!("--k 需要正整数");
                                std::process::exit(2);
                            }
                        }
                    }
                    "--mode" => {
                        i += 1;
                        match args.get(i).map(|s| s.as_str()) {
                            Some(v @ ("both" | "parallel" | "sequential" | "agg" | "seq")) => mode = v.to_string(),
                            _ => {
                                eprintln!("--mode 需为 both | parallel | sequential");
                                std::process::exit(2);
                            }
                        }
                    }
                    other => {
                        eprintln!("未知参数: {other}（--help 查看帮助）");
                        std::process::exit(2);
                    }
                }
                i += 1;
            }
            match demo::run_demo(&output, k, &mode) {
                Ok(result) => {
                    let failed = result.get("failed").and_then(|v| v.as_i64()).unwrap_or(0);
                    std::process::exit(if failed > 0 { 1 } else { 0 });
                }
                Err(e) => {
                    eprintln!("demo 失败: {e}");
                    std::process::exit(1);
                }
            }
        }
        other => {
            eprintln!("未知子命令: {other}（--help 查看帮助）");
            std::process::exit(2);
        }
    }
}

