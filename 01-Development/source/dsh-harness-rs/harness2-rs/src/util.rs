//! Small shared utilities: filesystem helpers, path normalisation, glob matching.

use std::fs;
use std::path::{Path, PathBuf};

pub type Tree = std::collections::BTreeMap<String, String>;

pub fn norm_slashes(p: &str) -> String {
    p.replace('\\', "/")
}

/// Normalise a relative path, rejecting escapes before it is joined to a directory.
pub fn normalize_rel(rel: &str) -> Result<String, String> {
    let mut r = rel.trim().replace('\\', "/");
    if r.starts_with('/') || r.split('/').any(|seg| seg == "..") {
        return Err(format!("path escapes the harness: {rel:?}"));
    }
    while let Some(stripped) = r.strip_prefix("./") {
        r = stripped.to_string();
    }
    Ok(r.trim_matches('/').to_string())
}

pub fn is_dir(p: &str) -> bool {
    Path::new(p).is_dir()
}

pub fn is_file(p: &str) -> bool {
    Path::new(p).is_file()
}

pub fn read_to_string_opt(p: &Path) -> Option<String> {
    fs::read(p).ok().map(|b| String::from_utf8_lossy(&b).into_owned())
}

pub fn write_file(p: &Path, content: &str) -> Result<(), String> {
    write_file_bin(p, content.as_bytes())
}

pub fn write_file_bin(p: &Path, content: &[u8]) -> Result<(), String> {
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create_dir_all {}: {e}", parent.display()))?;
    }
    fs::write(p, content).map_err(|e| format!("write {}: {e}", p.display()))
}

/// Sorted recursive walk of files under `root` (relative slash paths).
pub fn walk_files(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    fn rec(dir: &Path, out: &mut Vec<PathBuf>) {
        let Ok(rd) = fs::read_dir(dir) else { return };
        for entry in rd.flatten() {
            let p = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if p.is_dir() {
                if name == "__pycache__" || name == ".git" {
                    continue;
                }
                rec(&p, out);
            } else if p.is_file() {
                out.push(p);
            }
        }
    }
    if root.is_dir() {
        rec(root, &mut out);
    }
    out.sort();
    out
}

pub fn rel_posix(root: &Path, p: &Path) -> String {
    p.strip_prefix(root)
        .map(|r| norm_slashes(&r.to_string_lossy()))
        .unwrap_or_else(|_| norm_slashes(&p.to_string_lossy()))
}

pub fn remove_dir_all_opt(p: &Path) {
    if p.is_dir() {
        let _ = fs::remove_dir_all(p);
    }
}

pub fn copy_dir_all(src: &Path, dst: &Path, skip: &dyn Fn(&str) -> bool) -> Result<usize, String> {
    let mut n = 0usize;
    for p in walk_files(src) {
        let rel = rel_posix(src, &p);
        if skip(&rel) {
            continue;
        }
        let to = dst.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
        if let Some(parent) = to.parent() {
            let _ = fs::create_dir_all(parent);
        }
        fs::copy(&p, &to).map_err(|e| format!("copy {}: {e}", p.display()))?;
        n += 1;
    }
    Ok(n)
}

/// fnmatch-style glob over a slash path: `*` matches any run (including `/`), `?` one char.
/// Mirrors Python's `fnmatch.fnmatch` (which also lets `*` cross `/`).
pub fn fnmatch(name: &str, pattern: &str) -> bool {
    fnmatch_bytes(name.as_bytes(), pattern.as_bytes())
}

fn fnmatch_bytes(name: &[u8], pat: &[u8]) -> bool {
    let (mut ni, mut pi) = (0usize, 0usize);
    let mut star: Option<usize> = None;
    let mut mark = 0usize;
    while ni < name.len() {
        if pi < pat.len() && (pat[pi] == b'?' || pat[pi] == name[ni]) {
            ni += 1;
            pi += 1;
        } else if pi < pat.len() && pat[pi] == b'*' {
            star = Some(pi);
            mark = ni;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ni = mark;
        } else {
            return false;
        }
    }
    while pi < pat.len() && pat[pi] == b'*' {
        pi += 1;
    }
    pi == pat.len()
}

/// Digest bytes with SHA-1 (OpenSSL-style "SHA1"), hex lowercase.
pub fn sha1_hex(data: &[u8]) -> String {
    let digest = sha1(data);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let ml = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&ml.to_be_bytes());
    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h[0], h[1], h[2], h[3], h[4]);
        for i in 0..80 {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDC),
                _ => (b ^ c ^ d, 0xCA62C1D6),
            };
            let temp = a.rotate_left(5).wrapping_add(f).wrapping_add(e).wrapping_add(k).wrapping_add(w[i]);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for i in 0..5 {
        out[i * 4..i * 4 + 4].copy_from_slice(&h[i].to_be_bytes());
    }
    out
}

/// Python `hashlib.sha1(...).hexdigest()[:12]` as an integer (selection anon-id seed).
pub fn sha1_prefix_int(s: &str, n: usize) -> u64 {
    let hex = sha1_hex(s.as_bytes());
    u64::from_str_radix(&hex[..n], 16).unwrap_or(0)
}

/// Deterministic xorshift RNG seeded by an integer (stand-in for `random.Random(seed)`).
pub struct Rng(pub u64);

impl Rng {
    pub fn from_seed(seed: u64) -> Self {
        Rng(seed ^ 0x9E3779B97F4A7C15)
    }
    pub fn from_str_seed(s: &str) -> Self {
        // Python's `random.Random(str)` hashes with SHA-512; any stable hash is fine here.
        let hex = sha1_hex(s.as_bytes());
        let v = u64::from_str_radix(&hex[..16], 16).unwrap_or(0);
        Rng::from_seed(v)
    }
    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    pub fn gen_range(&mut self, n: usize) -> usize {
        if n == 0 {
            return 0;
        }
        (self.next_u64() % n as u64) as usize
    }
    /// Deterministic Fisher-Yates shuffle.
    pub fn shuffle<T>(&mut self, items: &mut [T]) {
        for i in (1..items.len()).rev() {
            let j = self.gen_range(i + 1);
            items.swap(i, j);
        }
    }
}

/// UTC now in RFC3339-ish form: `2026-12-24T03:19:07+00:00`.
pub fn now_iso() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days = secs / 86400;
    let rem = secs % 86400;
    let (h, m, s) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    let (y, mo, d) = civil_from_days(days as i64);
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{m:02}:{s:02}+00:00")
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

pub fn trim_decimal_2(v: f64) -> String {
    // Format like Python f"{v:.2f}" for totals; simple 2-decimal fixed output.
    format!("{v:.2}")
}
