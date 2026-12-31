# 完整性校验（integrity）

`checksums.sha256` 记录便携版关键文件的 SHA-256（`sha256sum` 格式）。

校验方法（在 `03-Distribution/portable` 目录下执行）：

```bash
sha256sum -c ../integrity/checksums.sha256
```

或 PowerShell：

```powershell
Get-FileHash .\DSH-Rust\DSH-Rust.exe -Algorithm SHA256
```

重新构建 `DSH-Rust.exe` 后务必重新生成并更新本目录的校验文件。
