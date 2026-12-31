//! harness2-rs — Rust rewrite of google-research/harness2 (core method + local demo).
//!
//! Exposed as a library so the DSH Rust shell can drive real recursive self-evolution
//! sessions through the same engine (see `dsh-harness-rs`'s `selfevolve` module, which
//! implements `BenchmarkAdapter` + `Proposer` on top of the running DSH Host).

pub mod context;
pub mod demo;
pub mod json;
pub mod ledger;
pub mod library;
pub mod prompts;
pub mod proposer;
pub mod recursion;
pub mod runmark;
pub mod schedule;
pub mod selection;
pub mod spec;
pub mod tree;
pub mod util;

#[cfg(test)]
mod tests;
