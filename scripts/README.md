# scripts

`setup.sh` is the only shell script: it bootstraps a fresh machine (installs Bun if missing, then dependencies)
and hands over to `teia setup`. Everything else lives in the `teia` CLI (`src/cli/`):

```bash
./scripts/setup.sh     # first install
teia                   # interactive menu (after setup, `teia` is on your PATH via bun link)
teia --help            # all commands
```
