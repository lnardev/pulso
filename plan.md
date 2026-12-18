# Plan de Desarrollo: Agentic Workspace Terminal

## 1. Objetivo del Proyecto

Construir una aplicación de escritorio multiplataforma (macOS y Linux) rápida y ligera que combine una terminal real con herramientas visuales orientadas a flujos de trabajo con agentes de IA.

La interfaz debe seguir un diseño oscuro minimalista dividido en **3 paneles redimensionables y colapsables**:

1. **Panel Izquierdo (Workspaces y Sesiones):**
   * Lista de proyectos/carpetas locales (Workspaces) con soporte para archivar workspaces.
   * Sesiones o terminales activas agrupadas por workspace con indicador de estado.
   * Barra inferior con métricas/indicadores de estado y accesos a configuración.

2. **Panel Central (Terminal PTY):**
   * **Barra superior:** Título de la sesión activa, selector rápido para abrir el workspace en un IDE externo (VS Code, Cursor, Zed) y un **botón dinámico de acción Git** (`Commit` cuando hay cambios locales, `Push` cuando hay commits pendientes) con menú desplegable que incluye:
     * `Pull`
     * `Push`
     * `Pull and push`
     * `Update from main` (traer y actualizar la rama actual desde `main`/`master`)
     * `Merge locally`
     * `Create PR`
     * `Archive workspace`
   * Sistema de pestañas (`+`) para múltiples terminales simultáneas.
   * Emulador de terminal real con soporte de colores ANSI, tablas Unicode y links clickeables a archivos locales (`ruta/archivo.ext:linea`).
   * Barra inferior de estado (opcional/extensible).

3. **Panel Derecho (Inspector de Proyecto):**
   * **Tab `Files`:** Árbol de archivos con buscador instantáneo (`Search files`), íconos por tipo de archivo y controles para refrescar/colapsar.
   * **Tab `Changes`:**
     * **Selector y creador de ramas** en la parte superior (ej. `feature/single-installer ▾`) para cambiar de rama o crear una nueva rápidamente.
     * **Resumen total de cambios** (ej. `All changes ▾  +404 -726`) con filtro (todos, staged, unstaged).
     * **Árbol de archivos modificados** mostrando estadísticas de líneas agregadas/eliminadas (`+35 -34`) por archivo y carpeta, con visor de `diff` al hacer clic.
   * **Tab `Pull request` (dinámica):**
     * Muestra el **número del PR activo** directamente en la pestaña (ej. `⑂ 88`) cuando la rama actual tiene un PR abierto.
     * **Barra de acciones:** Botón `View` (abre el PR en el navegador) y botón de refrescar (`↻`).
     * **Detalle del PR activo:** Título + `#número`, badge de estado (`Open` / `Draft` / `Merged`), nombre del repositorio (`owner/repo`), indicador circular de progreso de CI y **lista de checks agrupados por estado** (en progreso, fallidos, exitosos) mostrando nombre del job, workflow y duración/tiempo transcurrido (ej. `running 1m 20s`, `38s`).
     * **PRs pendientes del repositorio:** Lista de todos los PRs abiertos/pendientes (`gh pr list`) para consultarlos rápidamente o cambiar a su rama, y opción para crear un nuevo PR si la rama actual aún no tiene uno.

## 2. Stack Tecnológico

### Core & Backend (Rust — Tauri v2)

* **Framework:** Tauri v2 (`@tauri-apps/api`, `tauri`).
* **Terminal PTY:** `portable-pty` (creación de shell real `zsh`/`bash`/`fish`, resize dinámico y streaming bidireccional).
* **File Watcher:** `notify` (actualización reactiva del árbol de archivos y estado de Git).
* **Integración Git y GitHub:** Ejecución de subprocesos locales (`std::process::Command` / `tokio::process::Command`) llamando a `git` y `gh` CLI.
  * *Motivo:* Evita la complejidad de librerías nativas como `git2` o `octocrab` y reutiliza automáticamente las llaves SSH, configuraciones y sesiones ya autenticadas del usuario.

### Frontend (TypeScript + React)

* **UI & Estilos:** React 19, TypeScript, Tailwind CSS v4, `lucide-react` (íconos).
* **Layout:** `react-resizable-panels` para los 3 paneles con persistencia de tamaños.
* **Emulador de Terminal:** `@xterm/xterm` junto con `@xterm/addon-fit`, `@xterm/addon-web-links` y `@xterm/addon-webgl`.
* **Estado Global:** `zustand` (gestión de workspaces, pestañas, sesión activa y estado de paneles).

## 3. Arquitectura de Carpetas

```text
/
├── src-tauri/
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   └── src/
│       ├── main.rs
│       ├── lib.rs           # Registro de comandos y estado global de Tauri
│       ├── pty.rs           # Gestión de procesos PTY (spawn, write, resize, kill)
│       ├── fs.rs            # Lectura de árbol de archivos, búsqueda y apertura en IDE
│       ├── git.rs           # Wrapper de `git` CLI (status, diff, stats, branches, push/pull, merge)
│       ├── pr.rs            # Wrapper de `gh` CLI (pr view, pr list, checks, create)
│       └── config.rs        # Persistencia de workspaces, archivados y preferencias en JSON
├── src/
│   ├── main.tsx
│   ├── App.tsx              # Layout principal de 3 paneles
│   ├── store/
│   │   └── useAppStore.ts   # Estado global (Zustand)
│   ├── components/
│   │   ├── SidebarLeft/     # Workspaces, lista de sesiones, footer
│   │   ├── TerminalPane/    # TopBar (IDE, botón/menú Git), Tabs, instancia de xterm.js
│   │   └── SidebarRight/    # Contenedor de tabs: Files, Changes (Branch + Tree), PullRequest (Detalle + Checks + Pendientes)
│   └── lib/
│       └── tauri.ts         # Wrappers tipados para invoke() y eventos de Tauri
└── plan.md
```

## 4. Contratos de Comandos Tauri (IPC)

El backend en Rust debe exponer los siguientes comandos principales para el frontend:

### Terminal (PTY)

* `pty_spawn(session_id: String, cwd: String, cols: u16, rows: u16) -> Result<(), String>`
  * Inicia el shell por defecto del usuario en `cwd` y emite eventos `pty-output:{session_id}` con los bytes de salida y `pty-exit:{session_id}` al cerrar.
* `pty_write(session_id: String, data: String) -> Result<(), String>`
* `pty_resize(session_id: String, cols: u16, rows: u16) -> Result<(), String>`
* `pty_kill(session_id: String) -> Result<(), String>`

### Sistema de Archivos y Workspaces

* `fs_read_dir(path: String) -> Result<Vec<FileNode>, String>` (carga perezosa por carpeta, ordenando carpetas primero).
* `fs_search_files(root: String, query: String) -> Result<Vec<String>, String>` (ignorando `.git`, `node_modules`, `target`).
* `open_in_ide(path: String, ide: String) -> Result<(), String>` (ejecuta `code`, `cursor`, `zed`, etc.).
* `config_load() / config_save(config: AppConfig)` (guardado de workspaces activos, archivados y preferencias).

### Git — Ramas, Cambios y Sincronización (vía `git` CLI)

* `git_status(cwd: String) -> Result<GitStatus, String>` (`git status --porcelain=v2 --branch` + `git diff --numstat` para calcular `+ins -del` por archivo y el total, además de commits `ahead`/`behind`).
* `git_diff(cwd: String, file_path: String, staged: bool) -> Result<String, String>` (`git diff`).
* `git_stage(cwd: String, paths: Vec<String>) -> Result<(), String>`
* `git_commit(cwd: String, message: String, push: bool) -> Result<String, String>`
* `git_branches(cwd: String) -> Result<BranchList, String>` (lista ramas locales/remotas y rama actual).
* `git_checkout_branch(cwd: String, branch: String, create: bool) -> Result<String, String>` (`git checkout <branch>` o `git checkout -b <branch>`).
* `git_pull(cwd: String) -> Result<String, String>` (`git pull`).
* `git_push(cwd: String) -> Result<String, String>` (`git push` con `-u origin <branch>` si no tiene upstream).
* `git_pull_and_push(cwd: String) -> Result<String, String>` (`git pull --rebase && git push`).
* `git_update_from_main(cwd: String, base_branch: Option<String>) -> Result<String, String>` (detecta `main`/`master`, hace `git fetch origin <base>` y `git merge origin/<base>` o rebase en la rama actual).
* `git_merge_locally(cwd: String, source_branch: String) -> Result<String, String>` (`git merge <source_branch>`).

### Pull Requests y Checks (vía `gh` CLI)

* `gh_pr_current(cwd: String) -> Result<Option<PrDetail>, String>` (`gh pr view --json number,title,state,url,headRefName,statusCheckRollup` para obtener el PR de la rama actual y el detalle de cada check con su estado, workflow, `startedAt` y `completedAt`).
* `gh_pr_list(cwd: String) -> Result<Vec<PrSummary>, String>` (`gh pr list --state open --json number,title,state,author,headRefName,url,updatedAt` para listar los PRs pendientes del repositorio).
* `gh_pr_create(cwd: String, title: String, body: String, draft: bool) -> Result<String, String>` (`gh pr create`).
* `open_external_url(url: String) -> Result<(), String>` (para el botón `View` y abrir links de checks en el navegador).

## 5. Fases de Implementación

### Fase 1: Esqueleto, Layout y Terminal Real (MVP)

- [ ] Inicializar proyecto con Tauri v2 + Vite + React + TypeScript + Tailwind CSS.
- [ ] Configurar tema oscuro minimalista (`#0d1117` / `#161b22` / bordes sutiles `#262b33`, tipografía monoespaciada).
- [ ] Construir layout de 3 paneles redimensionables y colapsables con `react-resizable-panels`.
- [ ] Implementar `pty.rs` en Rust usando `portable-pty` con un `HashMap` protegido por `Mutex` para manejar múltiples sesiones.
- [ ] Integrar `xterm.js` en `TerminalPane` conectado a los comandos `pty_*` y con `FitAddon` sincronizado al redimensionar la ventana o los paneles.
- [ ] Soportar creación (`+`) y cierre de múltiples pestañas de terminal.

### Fase 2: Panel Izquierdo (Workspaces y Sesiones)

- [ ] Integrar diálogo nativo de Tauri (`@tauri-apps/plugin-dialog`) para seleccionar carpetas locales y agregarlas como Workspaces.
- [ ] Persistir la lista de workspaces (activos y archivados) en disco (`config.rs`).
- [ ] Agrupar las sesiones de terminal por workspace en el panel izquierdo y permitir cambiar entre ellas con un clic.
- [ ] Agregar acción `Archive workspace` y opción para ver/restaurar archivados.
- [ ] Agregar barra inferior en el panel izquierdo con indicadores de estado y botón de configuración (selección de IDE preferido y shell).

### Fase 3: Panel Derecho — `Files`, `Changes`, Ramas y Menú Git

- [ ] **Tab `Files`:** Implementar árbol de archivos expandible con íconos por extensión, botón de refrescar/colapsar todo y barra `Search files` con filtrado rápido.
- [ ] **Tab `Changes` (Ramas + Árbol con Stats):**
  - Selector de rama en la parte superior con búsqueda y opción para **crear nueva rama** (`checkout -b`).
  - Cabecera de resumen (`All changes ▾ +X -Y`) y árbol de archivos modificados mostrando contadores `+ins` / `-del` en verde y rojo.
  - **Visor de Diff:** Al hacer clic en un archivo, abrir el diff con resaltado de líneas agregadas/eliminadas.
- [ ] **Botón dinámico y menú Git en la barra superior:**
  - Mostrar `Commit` si hay cambios sin commitear o `Push` si hay commits locales listos para subir.
  - Menú desplegable con: `Pull`, `Push`, `Pull and push`, `Update from main`, `Merge locally`, `Create PR` y `Archive workspace`.
  - Modal/popover rápido para `Commit` (seleccionar archivos, mensaje y ejecutar).
- [ ] Conectar `notify` en Rust para refrescar automáticamente `Files` y `Changes` cuando haya cambios en el disco.

### Fase 4: Panel Derecho — `Pull request`, Checks en Vivo y Pulido Final

- [ ] **Tab `Pull request`:**
  - Mostrar el número de PR en la etiqueta de la pestaña (ej. `⑂ 88`) cuando exista un PR activo en la rama.
  - Sub-barra con botón `View` (abre el PR en GitHub) y botón de refrescar (`↻`), más polling ligero automático mientras haya checks en estado `IN_PROGRESS`.
  - **Vista de PR activo:** Título, número, estado (`Open`), repositorio, gráfico circular resumen de checks y secciones colapsables agrupadas (`in progress`, `failed`, `successful`) con nombre del job, workflow y duración/tiempo transcurrido en vivo.
  - **Lista de PRs pendientes:** Mostrar todos los PRs abiertos del repositorio (`gh pr list`) con opción de ver su detalle, hacer checkout de su rama o crear un nuevo PR.
- [ ] **Links clickeables en terminal:** Registrar un link provider en `xterm.js` que detecte patrones `ruta/al/archivo.ext:123` y abra el archivo en el IDE configurado o lo resalte en el panel derecho.
- [ ] **Atajos de teclado:**
  - `Cmd/Ctrl + T`: Nueva pestaña de terminal en el workspace activo.
  - `Cmd/Ctrl + W`: Cerrar pestaña activa.
  - `Cmd/Ctrl + B`: Ocultar/mostrar panel izquierdo.
  - `Cmd/Ctrl + J`: Ocultar/mostrar panel derecho.
  - `Cmd/Ctrl + P`: Enfocar el buscador de archivos (`Search files`).
  - `Cmd/Ctrl + Shift + A`: Archivar workspace actual.

## 6. Reglas de Operación para el Agente de IA

1. **Avance incremental:** Completa **una sola fase a la vez**. No pases a la siguiente fase sin confirmación.
2. **Verificación obligatoria:** Antes de dar por terminada cualquier tarea o fase, ejecuta `cargo check` (en `src-tauri`) y `npm run build` (en la raíz) y corrige cualquier error o warning crítico.
3. **Manejo de errores:** Si `git` o `gh` no están instalados, el directorio no es un repositorio Git, o ocurre un conflicto de merge al hacer `Pull` / `Update from main`, mostrar un mensaje claro en la UI sin romper la aplicación.
4. **Portabilidad:** No hardcodear rutas de macOS ni el shell `/bin/zsh`; detectar el shell desde las variables de entorno (`SHELL`) con fallback seguro.
5. **Estilo visual:** Mantener espaciados compactos, bordes de `1px` sutiles, sin sombras pesadas ni animaciones innecesarias.