//! Benchmarks the Rust analysis engine on the shared datasets produced by
//! `scripts/generate-bench-data.mjs`.
//!
//! ```bash
//! node scripts/generate-bench-data.mjs
//! cargo run --release --manifest-path rust/Cargo.toml -p devproof-core \
//!   --example bench_analysis -- rust/target/bench-data
//! ```
//!
//! Two warm-up runs are followed by repeated measured runs; the median is
//! reported. RSS is the current process RSS, a coarse figure shared with the
//! loaded fixtures.

use devproof_core::{analyze_logs, LogSection};
use std::fs;
use std::hint::black_box;
use std::path::PathBuf;
use std::time::Instant;

fn runs_for(name: &str) -> usize {
    match name {
        "small" => 30,
        "medium" => 15,
        "large" => 5,
        "repeated" | "stack" => 10,
        _ => 5,
    }
}

fn median(mut values: Vec<f64>) -> f64 {
    values.sort_by(|a, b| a.partial_cmp(b).expect("finite timings"));
    let middle = values.len() / 2;
    if values.len() % 2 == 1 {
        values[middle]
    } else {
        (values[middle - 1] + values[middle]) / 2.0
    }
}

fn rss_mb() -> Option<f64> {
    let status = fs::read_to_string("/proc/self/status").ok()?;
    let line = status.lines().find(|line| line.starts_with("VmRSS:"))?;
    let kilobytes: f64 = line.split_whitespace().nth(1)?.parse().ok()?;
    Some(kilobytes / 1024.0)
}

fn main() {
    let directory = PathBuf::from(
        std::env::args()
            .nth(1)
            .unwrap_or_else(|| "rust/target/bench-data".to_string()),
    );
    println!(
        "engine: Rust ({} {})",
        env!("CARGO_PKG_NAME"),
        env!("CARGO_PKG_VERSION")
    );
    println!("dataset,median_ms,min_ms,mean_ms,MiB_per_s,rss_mb");
    for name in ["small", "medium", "large", "repeated", "stack"] {
        let path = directory.join(format!("{name}.json"));
        let text = fs::read_to_string(&path)
            .unwrap_or_else(|error| panic!("could not read {}: {error}", path.display()));
        let sections: Vec<LogSection> =
            serde_json::from_str(&text).expect("benchmark data must match LogSection");
        let bytes: usize = sections.iter().map(|section| section.content.len()).sum();

        for _ in 0..2 {
            black_box(analyze_logs(&sections));
        }

        let mut times = Vec::new();
        for _ in 0..runs_for(name) {
            let started = Instant::now();
            black_box(analyze_logs(&sections));
            times.push(started.elapsed().as_secs_f64() * 1_000.0);
        }
        let median_ms = median(times.clone());
        let min_ms = times.iter().copied().fold(f64::INFINITY, f64::min);
        let mean_ms = times.iter().sum::<f64>() / times.len() as f64;
        let mib_per_second = bytes as f64 / 1_048_576.0 / (median_ms / 1_000.0);
        let rss = rss_mb().unwrap_or(0.0);
        println!("{name},{median_ms:.2},{min_ms:.2},{mean_ms:.2},{mib_per_second:.1},{rss:.0}");
    }
}
