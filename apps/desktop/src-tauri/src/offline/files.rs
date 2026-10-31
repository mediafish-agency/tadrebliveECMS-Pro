//! Replacing a file whole: write a temporary one, flush it, rename it over. A crash leaves the old file or the new one, never half of either.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

pub fn tmp_of(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".tmp");
    PathBuf::from(name)
}

fn open_new(tmp: &Path) -> std::io::Result<fs::File> {
    let mut o = OpenOptions::new();
    o.create(true).write(true).truncate(true);
    // macOS and Linux have no DPAPI (secure.rs): only this user may read the files
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(tmp)
}

#[cfg(windows)]
fn replace(from: &Path, to: &Path) -> std::io::Result<()> {
    crate::win::replace_file(from, to)
}

#[cfg(not(windows))]
fn replace(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::rename(from, to)?;
    match to.parent() {
        Some(dir) => fs::File::open(dir)?.sync_all(),
        None => Ok(()),
    }
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = tmp_of(path);
    let written = (|| {
        let mut f = open_new(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        replace(&tmp, path)
    })();
    if written.is_err() {
        // a full disk needs this room back; the old file was not touched
        let _ = fs::remove_file(&tmp);
    }
    written
}
