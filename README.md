# Pulso

Aplicación de escritorio para trabajar con terminales por proyecto, con terminales en otras máquinas que siguen corriendo aunque cierres la app o se corte la conexión.

Hecha con Tauri 2, Rust, React y xterm.js.

## Qué hace

- **Workspaces:** cada carpeta agrupa sus terminales. Se pueden fijar, etiquetar, renombrar y archivar.
- **Paneles:** divide la zona central a la derecha o hacia abajo, y maximiza un panel.
- **Archivos y Git:** árbol y búsqueda de archivos, visor con resaltado y Markdown, cambios y diffs, ramas, commit, push, pull, merge y creación de Pull Requests.
- **Editor externo:** abre el proyecto en VS Code, Cursor o Zed.
- **Agentes:** detecta Claude Code, Codex, Gemini y OpenCode en las terminales locales y avisa de su estado.
- **Máquinas remotas:** terminales persistentes en otros equipos por SSH.
- **Apariencia:** temas, fuentes y tamaños configurables.

## Sistemas compatibles

| Sistema | Como app | Como máquina remota |
| :--- | :--- | :--- |
| macOS | Sí | El daemon compila; la instalación remota en un Mac no se ha probado |
| Linux (x86_64, aarch64) | Sin comprobar | Sí |
| Windows | No | No |

## Requisitos

- Node.js 24 y Rust estable (desarrollado con Rust 1.100).
- Los [requisitos de Tauri](https://tauri.app/start/prerequisites/) de tu sistema.
- `git`. Para crear Pull Requests, también [`gh`](https://cli.github.com/).
- Para máquinas remotas, el cliente `ssh` del sistema.

## Empezar

```sh
npm ci
npm run tauri dev
```

Para generar el instalador:

```sh
npm run tauri build
```

Antes de instalar el daemon en otras máquinas, lee la sección siguiente: sus binarios no están en el repositorio.

## Binarios del daemon

El botón `Install` envía a la otra máquina un binario incluido en la app. El workflow [`daemon`](.github/workflows/daemon.yml) los compila para Linux y macOS. Descárgalos antes de compilar la app:

```sh
gh run list --workflow daemon --limit 5
gh run download <id-de-la-ejecución> -D src-tauri/daemon-bin
```

Cada binario queda en `src-tauri/daemon-bin/<sistema>/pulso-daemon`.

## Máquinas remotas

1. En `Settings → Machines`, pulsa `Add a machine`. Elige un alias de `~/.ssh/config` o escribe `usuario@host` y el puerto.
2. Pulsa `Install` en la tarjeta de la máquina.
3. En la barra lateral, abre una terminal con el `+` de la máquina.

Cerrar la app o perder la red solo desconecta: la sesión sigue en la máquina y vuelve con su salida reciente (hasta 1 MiB). Cerrar la pestaña termina la sesión.

El clic derecho sobre una máquina ofrece:

| Opción | Efecto |
| :--- | :--- |
| `Disconnect` | Quita sus terminales de la vista; siguen corriendo |
| `Refresh terminals` | Las vuelve a traer |
| `Details` | Destino, puerto, estado, sistema y daemon |
| `Stop…` | Termina todas sus terminales y el daemon |
| `Remove…` | Quita la máquina de Pulso |

### Acceso SSH

Pulso nunca pide ni guarda contraseñas. La conexión tiene que funcionar sin preguntas:

- Usa una llave, cargada en `ssh-agent` si tiene frase de paso.
- Conéctate una vez desde una terminal para aceptar la llave del host.

En la máquina remota, el daemon vive en `~/.pulso`. `Uninstall`, en `Settings → Machines`, lo detiene y borra esa carpeta.

Limitación conocida: si cierras una pestaña mientras la máquina no responde y luego sales de la app, la sesión sigue viva allí.

## Atajos

| Acción | macOS | Linux |
| :--- | :--- | :--- |
| Dividir a la derecha | `⌘\` | `Ctrl+⇧+\` |
| Dividir abajo | `⇧⌘\` | `Ctrl+Alt+\` |
| Archivar el workspace | `⇧⌘⌫` | `Ctrl+⇧+⌫` |

## Desarrollo

```sh
npm run test                                                  # interfaz
npm run build                                                 # tipos y bundle
cargo test --manifest-path src-tauri/Cargo.toml --workspace   # app y daemon
```

| Carpeta | Contenido |
| :--- | :--- |
| `src/` | Interfaz en React |
| `src-tauri/src/` | Backend de la app |
| `src-tauri/daemon/` | `pulso-daemon`: terminales, historial, protocolo y cliente |

## Licencia

[GPL 3.0](LICENSE) (`GPL-3.0-only`).
