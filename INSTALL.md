# AeroVerify: install and start

*Türkçe: [KURULUM.md](KURULUM.md)*

There are two ways. If you only want to use AeroVerify, take **way 1**; if you want to work on the code, take **way 2**.

## 1. Portable package (recommended, nothing to install)

You do not need Node.js, Python or a compiler; everything is inside the package.

1. Download `AeroVerify-<version>-windows-x64.zip` from the **Releases** page on GitHub.
2. Right-click the zip and choose **Extract All**. Do not run it from inside the zip.
3. Double-click **`AeroVerify.cmd`** in the extracted folder.
   - If Windows shows "Windows protected your PC", choose **More info → Run anyway**. This warning is normal because the file is an unsigned script.
   - The first start asks whether to add a desktop shortcut.
4. The browser opens by itself (`http://127.0.0.1:3001`). The console starts in English; switch to Turkish with **EN / TR** at the top right.

**To stop**, close the black console window. Nothing keeps running in the background.
**To uninstall**, delete the folder.

## 2. From source (developers)

```
git clone https://github.com/dundaryusuf566-maker/aeroverify.git
```

Then double-click **`AeroVerify.cmd`** in the folder. The launcher:

| If this is missing | What happens |
| :--- | :--- |
| Node.js 20.6+ | Offers to install it with `winget` (`OpenJS.NodeJS.LTS`) |
| Python 3.10+ | Offers to install it with `winget` (`Python.Python.3.12`) |
| C++20 compiler | Offers to install it with `winget` (`BrechtSanders.WinLibs.POSIX.UCRT`, no MSYS2 needed) |
| npm dependencies | Runs `npm ci` |
| C++ kernel, user interface | Rebuilds them only when the sources changed |

To install without any questions: `AeroVerify.cmd --yes`.
Every install asks for approval first. The Windows administrator prompt may appear.

**Linux / macOS:** `sh aeroverify.sh`. Node.js 20.6+, Python 3 and g++/clang++ must already be installed.

Launcher messages follow the system language (English or Turkish). Set `AEROVERIFY_LANG=en` or `AEROVERIFY_LANG=tr` to choose.

## Troubleshooting

| Situation | Fix |
| :--- | :--- |
| See what is missing | `node scripts/aeroverify.mjs doctor` (in the package: `runtime\node\node.exe app\aeroverify.mjs doctor`) |
| Port 3001 is used by another program | The launcher picks the next free port. For a fixed port write `PORT=3005` in `.env`. |
| AeroVerify is already open | Double-clicking again does not start a second server; it only opens the browser. |
| "Python not found" | The closed-loop agent will not work; everything else does. The portable package does not have this problem. |
| Flight test with Mission Planner SITL | Start SIMULATION → Multirotor in Mission Planner and use port **5762** in AeroVerify. |

## Language of the server and the MCP tools

- The web console sends its language with each request; verdicts, diagnoses and reports come back in that language.
- MCP clients (stdio) get English. Set `AEROVERIFY_LANG=tr` for Turkish.
- The C++ kernel and the Python agent take `"lang": "tr"` in their JSON input (CLI: `--lang tr`); the default is English.

## Building the portable package yourself

On Windows, in the source folder:

```
npm run package -- --smoke
```

This creates `release\AeroVerify-<version>-windows-x64.zip`. `--smoke` starts the package independent of the source folder and checks the user interface, the C++ kernel and the Python agent.

When a tag such as `v1.16.0` is pushed, `.github/workflows/release.yml` builds the same package on GitHub and attaches it to the Releases page.
