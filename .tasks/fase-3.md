# Pulso — Fase 3: panel derecho (`Files`, `Changes`, ramas y menú Git)

Fuente: `plan.md` § 1 (panel derecho y barra superior), § 4 (contratos de Git y archivos) y § 5, Fase 3. Incluye los dos avisos abiertos de `src-tauri/src/agents.rs` de la revisión de la Fase 2 (2026-12-18).

### Architecture & Context
* **Affected:** `src-tauri/src/{lib.rs,agents.rs,ide.rs}`, nuevos `src-tauri/src/{files.rs,git.rs,gh.rs,watch.rs}`, `src-tauri/Cargo.toml`, `src/lib/tauri.ts`, nuevos `src/lib/{fileIcons.ts,changes.ts}`, `src/store/`, `src/components/SidebarRight/`, `src/components/TerminalPane/`.
* **Verify with:** `npm run test`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`, `cargo check --manifest-path src-tauri/Cargo.toml`.
* **Baseline:** `Tests  76 passed (76)` (vitest); `test result: ok. 42 passed; 0 failed` (cargo), en `main` @ `d6c6b2d`.
* **Dependencia nueva (aprobada con este plan):** crate `notify = "9"` (9.0.0, CC0-1.0, Rust ≥ 1.91; aquí 1.100), solo en el Slice 7, porque `plan.md` lo nombra para el refresco automático. Nada nuevo en npm.
* **Assumptions:**
  * El visor de diff se abre dentro del panel derecho, en lugar del árbol, con un botón para volver; diff unificado sin resaltado de sintaxis.
  * Un clic en un archivo de `Files` lo abre en el IDE preferido (`open_in_ide` pasa a aceptar archivos).
  * `Files` muestra todo menos `.git`. `Search files` busca por subcadena sin distinguir mayúsculas en la ruta relativa, ignora `.git`, `node_modules` y `target`, y devuelve como máximo 200 resultados, primero los que coinciden en el nombre.
  * Git se ejecuta con la CLI `git`, argumentos fijos y nunca a través de una shell. Es no interactivo (`GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`, `GIT_MERGE_AUTOEDIT=no`, stdin vacío) y las operaciones de red se cortan a los 120 s.
  * `Pull` usa `git pull` con la configuración del usuario. `Update from main` hace merge, no rebase, para no reescribir historia publicada. `Merge locally` fusiona la rama elegida en la actual, como dice el contrato.
  * `Commit` añade los archivos elegidos y hace commit. Nunca se usa `--no-verify` ni `--force`.
  * `Create PR` sube la rama antes si hace falta, usa la rama base por defecto del repositorio y ejecuta `gh` desde la shell de login (en macOS una app gráfica no hereda el `PATH` del usuario). La pestaña `Pull request` sigue en la Fase 4.
  * Los archivos sin seguir cuentan sus líneas como `+N` si son texto de hasta 1 MiB; los binarios no muestran contadores.
  * Agentes: siguen sin reconocerse las opciones que llevan valor antes del programa (`node --require x.js …/codex`).
  * Se recomienda un commit por slice, para respetar el límite de 400 líneas (la Fase 2 entró en uno de 2.463).
  * Fuera de esta fase: pestaña `Pull request`, checks, `open_external_url`, links de archivo en la terminal y atajos (Fase 4); preparar o descartar trozos sueltos (*hunks*); descartar cambios; marcar las casillas de la Fase 2 en `plan.md`; Linux sin probar.
* **Branch:** `feature/fase-3-panel-derecho` (crear antes de orquestar; nunca `main`).
* **Skills:** `testing` en todos; `diagnosing-bugs` en 1; `security-audit` en 2, 3, 4, 5 y 6; `impeccable` en 2, 3, 4, 5 y 6.

### Slice 1: Avisos de `agents.rs` (cadenas con `|` y opciones antes del programa)
* **Scope:** `src-tauri/src/agents.rs`
* **Risk:** low
* **Acceptance:**
  * Una terminal con `true | claude` (el líder del grupo ya terminó) lista `claude` → test en `agents.rs` con una sesión real y un script llamado `claude`.
  * Cada sondeo hace una sola llamada `ps -ax -o pid=,pgid=,command=` y busca el agente entre todos los procesos del grupo en primer plano → test de `parse_processes` con una salida fija.
  * `identify` salta las opciones tras el intérprete y toma el módulo tras `-m`: `node --no-warnings /x/gemini` → `gemini`, `python -m aider` → `aider` → tabla existente.
* **Edge cases (≤ 5):**
  * El líder sigue vivo y no es un agente (`claude | tee log`) → se lista `claude`.
  * Ningún proceso del grupo es un agente → no aparece.
  * `python -m` sin módulo → `None`.
  * `ps` falla → se conserva la lista anterior (test actual).
  * Grupo con dos agentes → se lista el de menor pid.
* **RED:** filas nuevas en `agents_are_recognised_by_program_or_script` y test de sesión con `true | <script>`; fallan con `None` y con `last scan: Some([])`.
* **GREEN:** `command_lines` pasa a agrupar por `pgid` (`HashMap<i32, Vec<String>>`); `identify` recorre las palabras tras el intérprete.
* **DoD:** `cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml`

### Slice 2: Pestaña `Files` (árbol, búsqueda e íconos)
* **Scope:** nuevo `files.rs`, `lib.rs`, `ide.rs`, `SidebarRight/{SidebarRight,FileTree,FileSearch}.tsx`, nuevo `lib/fileIcons.ts`, `lib/tauri.ts`
* **Risk:** low (solo lectura)
* **Acceptance:**
  * `fs_read_dir(path) -> Vec<FileNode { name, path, isDir }>`: carpetas primero, orden por nombre sin distinguir mayúsculas, sin `.git` → tests en `files.rs` sobre una carpeta temporal.
  * `fs_search_files(root, query) -> Vec<String>` con las reglas de los supuestos → tests en `files.rs`.
  * Pestañas `Files` / `Changes` (`role="tablist"`); el árbol carga cada carpeta al abrirla; `Refresh` recarga y `Collapse all` cierra todo → `FileTree.test.tsx`.
  * `Search files` muestra resultados al escribir y Escape vuelve al árbol → `FileSearch.test.tsx`.
  * Ícono por extensión → tabla en `fileIcons.test.ts`.
  * Clic en un archivo → `open_in_ide(archivo, ide)` → test en `ide.rs` con un archivo y en `FileTree.test.tsx`.
* **Edge cases (≤ 5):**
  * Sin workspace (`Home`) → `Open a workspace to browse files`.
  * Carpeta vacía → `Empty folder`.
  * Carpeta sin permiso de lectura → error en ese nodo; el resto del árbol funciona.
  * Enlace simbólico en bucle → la búsqueda no lo sigue y termina.
  * Nombres con espacios o Unicode → llegan intactos.
* **RED:** tests en `files.rs` (`cannot find function read_dir`), `FileTree.test.tsx` y `FileSearch.test.tsx` (import sin resolver).
* **GREEN:** recorrido con `std::fs` sin seguir enlaces; comandos `#[tauri::command(async)]`.
* **DoD:** `npm run test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml`

### Slice 3: Pestaña `Changes` de solo lectura (resumen, árbol con contadores y diff)
* **Scope:** nuevo `git.rs`, `lib.rs`, `SidebarRight/Changes/{ChangesView,ChangeTree,DiffView}.tsx`, nuevo `lib/changes.ts`, store (estado Git del workspace activo), `lib/tauri.ts`
* **Risk:** low (solo lectura; ejecuta `git` con argumentos fijos)
* **Acceptance:**
  * `git_status(cwd) -> Option<GitStatus>` (rama, upstream, ahead, behind, archivos con estado y `+ins -del` preparados y sin preparar, totales) a partir de `git status --porcelain=v2 --branch -z` y `git diff [--cached] --numstat -z`; `None` si no es un repositorio → tests en `git.rs` sobre repositorios temporales, con `GIT_CONFIG_GLOBAL` aislado.
  * `git_diff(cwd, path, staged)` devuelve el diff unificado, incluido el de un archivo sin seguir (`--no-index`), cortado a 2 MiB con aviso → tests en `git.rs`.
  * Cabecera `All changes ▾ +X -Y` con filtro `All` / `Staged` / `Unstaged`, y árbol con totales por carpeta en verde y rojo → `ChangesView.test.tsx` y tabla de `buildChangeTree` en `changes.test.ts`.
  * Clic en un archivo → `DiffView` con líneas añadidas y eliminadas marcadas, y botón para volver → `DiffView.test.tsx` y tabla de `parseDiff`.
* **Edge cases (≤ 5):**
  * No es un repositorio → `Not a git repository`.
  * Archivo renombrado → `viejo → nuevo`.
  * Binario → `Binary file`, sin contadores.
  * Repositorio sin commits → nombre de rama, sin ahead/behind.
  * Rutas con espacios, comillas o Unicode → intactas (salida `-z`).
* **RED:** tests en `git.rs` (`cannot find function status`), `changes.test.ts`, `ChangesView.test.tsx`, `DiffView.test.tsx`.
* **GREEN:** `run_git(cwd, args, timeout)` único, con `GIT_OPTIONAL_LOCKS=0`, `LC_ALL=C` y `--` antes de las rutas.
* **DoD:** `npm run test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml`

### Slice 4: Selector de ramas (buscar, cambiar y crear)
* **Scope:** `git.rs`, `lib.rs`, `SidebarRight/Changes/BranchPicker.tsx`, `lib/tauri.ts`
* **Risk:** high (modifica la copia de trabajo del usuario)
* **Acceptance:**
  * `git_branches(cwd) -> BranchList` con ramas locales, remotas (sin `origin/HEAD`) y la actual → test en `git.rs`.
  * `git_checkout_branch(cwd, branch, create)` usa `git switch` o `git switch -c`, valida el nombre con `git check-ref-format --branch` y nunca lo trata como opción → tests, incluido un nombre que empieza por `-`.
  * El selector filtra al escribir y ofrece `Create branch <texto>` si no hay coincidencia exacta; elegir una rama remota crea la local que la sigue → `BranchPicker.test.tsx` y test en `git.rs`.
* **Compatibility (high risk):** nunca `--force`: los cambios locales se conservan al cambiar de rama cuando git lo permite, y un cambio que los pisaría devuelve `Err` y deja los archivos igual → test en `git.rs`.
* **Release rollback (high risk):** `git revert` del commit; en el repositorio del usuario basta volver a la rama anterior con el selector, porque nada se borra.
* **Edge cases (≤ 5):**
  * Nombre inválido (`a..b`, espacios) → `Err` sin ejecutar `switch`.
  * Crear una rama que ya existe → `Err` con el mensaje de git.
  * HEAD separado → muestra el SHA corto como actual.
  * Búsqueda vacía → todas las ramas, la actual primero.
  * El cambio falla → el error se ve en el selector y la rama actual no cambia.
* **RED:** tests en `git.rs` (`cannot find function branches`) y `BranchPicker.test.tsx`.
* **GREEN:** reutiliza `run_git`; refresca el estado Git tras cambiar.
* **DoD:** `npm run test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml`

### Slice 5: Botón Git, menú y diálogo de commit
* **Scope:** `git.rs`, `lib.rs`, `TerminalPane/{TerminalPane,GitButton,GitMenu,CommitDialog,MergeDialog}.tsx`, store, `lib/tauri.ts`
* **Risk:** high (modifica el repositorio y el remoto)
* **Acceptance:**
  * El botón muestra `Commit` con cambios, `Push` con ahead > 0 y sin cambios; se oculta en `Home` o fuera de un repositorio y se desactiva mientras corre una acción → `GitButton.test.tsx`.
  * El menú tiene `Pull`, `Push`, `Pull and push`, `Update from main`, `Merge locally`, `Create PR` (Slice 6) y `Archive workspace` (con la confirmación actual) → `GitMenu.test.tsx`.
  * El diálogo de commit elige archivos (todos marcados), pide mensaje y ofrece `Commit` / `Commit and push`; ejecuta `git add -- <rutas>` y `git commit -F -` (el mensaje va por stdin y conserva saltos de línea) → test en `git.rs` y `CommitDialog.test.tsx`.
  * `git_push` usa `-u origin HEAD` sin upstream; `git_pull_and_push` hace `git pull --rebase` y luego push; `git_update_from_main` detecta la base (`origin/HEAD`, `main`, `master`), hace `git fetch origin <base>` y `git merge --no-edit origin/<base>`; `git_merge_locally` hace `git merge --no-edit <rama>` → tests con un remoto *bare* local.
  * Una operación de red que no responde se corta a los 120 s y devuelve `Err` → test con tiempo límite corto y un `core.sshCommand` que duerme.
  * El resultado se ve: las últimas líneas de git al terminar bien y el error completo con `role="alert"` → tests de UI.
* **Compatibility (high risk):** los *hooks* del usuario se ejecutan; un `pre-commit` que rechaza devuelve `Err` y no crea commit → test en `git.rs`. Nunca `--no-verify` ni `--force`.
* **Release rollback (high risk):** `git revert` del commit; Pulso no deshace commits del usuario, que se deshacen con git.
* **Edge cases (≤ 5):**
  * Merge con conflictos → `Err` y `Changes` marca los archivos en conflicto.
  * Sin archivos elegidos o mensaje vacío → botones desactivados, sin commit.
  * Sin remoto `origin` → error claro en push y pull.
  * Push con HEAD separado → `Err` con el mensaje de git.
  * El remoto pide credenciales → falla sin colgarse (`GIT_TERMINAL_PROMPT=0` y tiempo límite).
* **RED:** tests en `git.rs` (`cannot find function commit`), `GitButton.test.tsx`, `GitMenu.test.tsx`, `CommitDialog.test.tsx`.
* **GREEN:** un comando por acción sobre `run_git`; el store refresca el estado tras cada acción.
* **DoD:** `npm run test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml`
* **Unidades (una por commit, el total pasa de 400 líneas):** A ejecutor de procesos compartido (`process.rs`); B commit, push, pull y pull+push (`git_actions.rs`); C update from main, merge locally y `PATH` de la shell de login; D estado, botón y menú; E diálogos de commit y merge.
* **Árboles para commitear por unidad** (`git read-tree <árbol>` en el índice): A `72f4ad69`, B `20a0520e`, C `9bb07085`, D `3e824809`, E `3ca5502c` (estado final, con los últimos arreglos). Base `05e958c`. Hash del diff: `c5fe6860a9acd87c0458d20640251f1aae680c2a`.

### Slice 5b: arreglos de la review de Slice 5 (BLOQUEADA, diff `c5fe6860a9acd87c0458d20640251f1aae680c2a`)
* **Risk:** high. Cada arreglo empieza con su test en RED; repetir `/review-audit` antes de `/commit`.
* **B1 (BLOCKER), commit parcial:** nunca pasar rutas a `git commit` (relee el árbol de trabajo y puede publicar `.env`). Si ningún archivo no elegido tiene algo en el índice: `git commit -F -`; si no, commit desde un `GIT_INDEX_FILE` temporal (`read-tree HEAD` + entradas elegidas con `update-index --index-info` / `--force-remove`). Con merge en curso y un archivo no elegido en el índice, rechazar antes del `add`.
* **B2 (BLOCKER), `spare_local_files`:** en merge revisar `HEAD...source --diff-filter=AMT`; en rebase `HEAD source --diff-filter=d`; revisar ancestros que no sean carpeta; decidir con `git ls-files --others -z -- <candidatos>` (también corrige el rechazo falso por cambio de mayúsculas o carpeta a archivo).
* **C1 (CRITICAL), conflictos:** guardar XY de las entradas `u`; solo permitir UU/AA en archivo regular, sin NUL ni marcadores.
* **C2 (CRITICAL), `git rm --cached`:** `status` une borrado + untracked de la misma ruta; `add` no vuelve a agregar un borrado ya en el índice.
* **Avisos 7 y 8 (aprobados):** `Cancel`/`Escape` inactivos mientras se hace commit; `run` refresca antes de marcar `running: false` y commit+push es un solo `run`.
* **Estado (2026-12-18):** hecho; vitest 333, cargo 144, build ok. Falta `/review-audit`.

### Slice 6: `Create PR`
* **Scope:** nuevo `gh.rs`, `lib.rs`, `TerminalPane/CreatePrDialog.tsx`, `GitMenu.tsx`, `lib/tauri.ts`
* **Risk:** high (acción hacia fuera: crea un PR en GitHub)
* **Acceptance:**
  * El diálogo pide título (por defecto, el asunto del último commit), cuerpo y borrador; sube la rama antes si no tiene upstream o tiene ahead > 0; ejecuta `gh pr create --title … --body-file - [--draft]` con `GH_PROMPT_DISABLED=1` y muestra la URL → `CreatePrDialog.test.tsx`.
  * `gh_pr_create(cwd, title, body, draft)` pasa título y cuerpo intactos (comillas, `$()`, saltos de línea) → test en `gh.rs` con un `gh` falso que guarda argumentos y stdin.
* **Compatibility (high risk):** el push previo usa el mismo `git_push` del Slice 5, sin `--force`.
* **Release rollback (high risk):** `git revert` del commit; un PR creado por error se cierra en GitHub.
* **Edge cases (≤ 5):**
  * `gh` no instalado → `gh is not installed or not on your PATH`.
  * `gh` sin sesión → se muestra su mensaje.
  * Ya existe un PR → se muestra el mensaje de `gh` con su URL.
  * Título vacío → botón desactivado.
  * La rama actual es la base → `Create PR` desactivado con el motivo.
* **RED:** test en `gh.rs` (`cannot find function create_pr`) y `CreatePrDialog.test.tsx`.
* **GREEN:** ejecución desde la shell de login como `ide.rs`, con los valores en variables de entorno.
* **DoD:** `npm run test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml`

* **Estado (2026-12-19):** hecho, sin commit y SIN review (Risk high: revisar en contexto aparte). vitest 376, cargo 154, build ok. No probado con GitHub real (tests con un `gh` falso).
* **Desviación:** `gh` se ejecuta directamente con el `PATH` de la shell de login, no dentro de un script; los valores van como argumentos y cuerpo por stdin. Sobre presupuesto: 520 líneas, de ellas unas 250 de tests.
* **Aparte (pedido en el chat):** icono del workspace de 20 a 16 px (`WorkspaceGroup.tsx`).

### Slice 7: Refresco automático con `notify`
* **Scope:** `Cargo.toml`, nuevo `watch.rs`, `lib.rs`, `lib/tauri.ts`, store, `FileTree.tsx`, `ChangesView.tsx`
* **Risk:** high (concurrencia y dependencia nueva)
* **Acceptance:**
  * `watch_workspace(path: Option<String>)` mantiene un solo observador, el del workspace activo, y emite `fs-changed` agrupado (como mucho uno cada 250 ms) → test en `watch.rs`: escribir 50 archivos produce pocos eventos.
  * Los cambios solo en `.git/objects`, `node_modules` o `target` no emiten; `.git/HEAD` y `.git/index` sí → test en `watch.rs`.
  * Cambiar de workspace detiene el anterior: no llegan eventos de la carpeta vieja → test en `watch.rs`.
  * Con `fs-changed` se refrescan el estado Git y las carpetas abiertas del árbol → tests de UI con el evento simulado.
* **Compatibility (high risk):** `Refresh` manual sigue funcionando; si el observador no arranca (límite de inotify, carpeta inexistente), devuelve `Err` y la app sigue sin refresco automático → test.
* **Release rollback (high risk):** `git revert`; no guarda datos.
* **Edge cases (≤ 5):**
  * Se borra la carpeta observada → el observador se detiene sin pánico.
  * `Home` → sin observador.
  * Cambios rápidos de workspace → solo queda el último.
  * Ráfaga de cambios → un solo evento por ventana de 250 ms.
  * La app se cierra con un observador activo → el hilo termina.
* **RED:** tests en `watch.rs` (`cannot find function watch`) y tests de UI con `fs-changed`.
* **GREEN:** un hilo que agrupa los eventos de `notify` y emite al frontend.
* **DoD:** `npm run test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml && cargo check --manifest-path src-tauri/Cargo.toml`

### Checklist
- [x] Slice 1: avisos de `agents.rs` — `true | claude` listado; `node --flag` y `python -m` reconocidos
- [x] Slice 2: pestaña `Files` — árbol perezoso, búsqueda, íconos y abrir en IDE
- [x] Slice 3: pestaña `Changes` de solo lectura — resumen, árbol con `+/-` y visor de diff
- [x] Slice 4: selector de ramas — buscar, cambiar y crear, sin `--force`
- [x] Slice 5: botón Git, menú y diálogo de commit — remoto *bare* en tests, tiempo límite y *hooks* respetados
- [x] Slice 5b: arreglos de la review — commit parcial, archivos sin seguimiento, conflictos y `rm --cached`
- [x] Slice 17b: `Enter` al renombrar una pestaña no debe llegar a la shell (ver abajo)
- [x] Slice 6: `Create PR` con `gh` — push previo, valores intactos
- [x] Slice 7: refresco automático con `notify` — eventos agrupados y un solo observador

### Slice 8: `Add project` y pie de íconos (pedido en el chat, 2026-12-18)
* **Referencias:** `/Users/leonardo/.paseo/uploads/upload_f3c24e2f-*/image.png` (pie) y `upload_a2b9e0ee-*/image.png` (ventana).
* **Scope:** nuevo `project.rs`, `lib.rs`, `git.rs` (visibilidad de `git_command`), `lib/tauri.ts`, `SidebarLeft/`, store.
* **Risk:** high (clona desde la red y crea carpetas).
* **Acceptance:** pie con agregar proyecto, archivados y ajustes; ventana con `Existing` (buscar o escribir ruta, `Browse`), `Clone` y `New folder`, atajos de flechas y `⌘1–3`. Clonar: URL nunca como opción, sin protocolos `ext`, sin pedir contraseñas, con tiempo límite.
* **Unidades:** A backend, B ventana, C pie.

- [x] Slice 8: `Add project` y pie de íconos

### Slice 9: ventana de ajustes con temas y fuentes (pedido en el chat, 2026-12-18)
* **Referencia:** `/Users/leonardo/.paseo/uploads/upload_4b179e28-45ed-419d-ae78-eec1f1f586eb/image.png`.
* **Scope:** `SidebarLeft/SettingsDialog.tsx` (pasa a ventana con `Look` y `General`), `index.css` (colores por tema), `XtermView.tsx` (tema y fuente), `useAppStore.ts`, `persistence.ts`, `lib/tauri.ts`, `config.rs`, `capabilities/default.json` (permiso de zoom).
* **Acceptance:** apariencia System/Light/Dark; temas Graphite, Ink, Moss, Atom One Dark y Paper; zoom con `Reset`; fuente, tamaño, grosor e interlineado de la terminal; todo se guarda y se aplica a las terminales abiertas. `General` conserva editor, shell y hooks de Claude.
* **Fuera:** Keyboard, Machines, Alerts, Updates, Privacy y Send feedback (sin función todavía).
* **Antes de empezar:** Slice 8 revisado y commiteado (comparten archivos).

- [x] Slice 9: ventana de ajustes — temas, apariencia, zoom y fuentes

### Slice 10: lista de workspaces con íconos de proyecto (pedido en el chat, 2026-12-18)
* **Referencia:** `/Users/leonardo/.paseo/uploads/upload_d91702d1-bf82-4570-a6d4-7859af451cfa/image.png`.
* **Scope:** `SidebarLeft/WorkspaceList.tsx`, store (hora de apertura de cada terminal).
* **Acceptance:** título `Workspaces`; cada proyecto con un cuadro de color y su inicial, y flecha para plegar sus terminales; cada terminal con punto de estado, título y antigüedad (`ahora`/`5m`/`2h`/`2d`); la activa resaltada. Sin el ícono de filtros (sin función).
* **Antes de empezar:** Slice 8 commiteado. Va antes del Slice 9 por ser pequeño.

- [x] Slice 10: lista de workspaces con íconos y terminales plegables

### Slice 11: tema de resaltado de sintaxis (pedido en el chat, 2026-12-18)
* **Referencia:** `/Users/leonardo/.paseo/uploads/upload_908484cf-e703-4748-b316-45cee844bcdb/image.png`.
* **Scope:** `lib/appearance.ts`, nuevo `lib/highlight.ts`, `SidebarLeft/Settings/` (sección `Syntax` con vista previa), `SidebarRight/Changes/DiffView.tsx`.
* **Risk:** high (dependencia nueva y campo nuevo en la configuración).
* **Dependencia (aprobada en el chat):** `shiki` 4.6.1 (MIT), con el motor de expresiones regulares de JavaScript porque el CSP no permite WebAssembly.
* **Acceptance:** `Highlight theme` con GitHub, Catppuccin, Dracula, Tokyo Night, One, Nord, Gruvbox y Solarized; independiente del tema de la app; vista previa; el visor de diff colorea el código y conserva el fondo verde/rojo de las líneas; se guarda.
* **Assumptions:** por defecto GitHub; con la app en claro se usa la variante clara del tema, y los que no la tienen (Dracula, Tokyo Night, Nord) mantienen su fondo oscuro.

- [x] Slice 11: tema de resaltado de sintaxis — ocho temas, vista previa y diff coloreado

### Slice 12: estilo del panel `Files` (pedido en el chat, 2026-12-18)
* **Referencia:** `/Users/leonardo/.paseo/uploads/upload_8fc4abda-5eea-4dee-aa09-a4f488dd41eb/image.png`.
* **Scope:** `SidebarRight/{FileTree,TreeFolder,FileToolbar,NewEntry,FileSearch}.tsx`, `lib/fileIcons.ts`, `index.css`, `lib/themes.ts`, `files.rs`, `project.rs`, `lib.rs`, `lib/tauri.ts`.
* **Risk:** low (crear archivos nunca sobrescribe).
* **Acceptance:** íconos de color por tipo y carpetas solo con flecha; barra de scroll delgada; botones de nuevo archivo, nueva carpeta, mostrar u ocultar ocultos y refrescar.

- [x] Slice 12: panel Files — íconos, scroll delgado y barra de herramientas

### Slice 13: sección `Keyboard` de ajustes (pedido en el chat, 2026-12-18)
* **Referencia:** `/Users/leonardo/.paseo/uploads/upload_a628107a-bdf2-4672-9877-5396ecc0623c/image.png`.
* **Acceptance:** tecla Option `Automatic` (Alt solo en teclados US/ABC), `Alt`, `Types characters`, `Left Option is Alt`, `Right Option is Alt`; se guarda y se aplica a las terminales abiertas; solo en macOS.
* **Risk:** high (campo nuevo en la configuración).

### Slice 14: sección `Alerts` de ajustes (pedido en el chat, 2026-12-18)
* **Referencia:** `/Users/leonardo/.paseo/uploads/upload_5bc419c3-4fde-4b4d-b574-9f4d752aa190/image.png`.
* **Acceptance:** `Play sounds`, probar los dos sonidos; nota en la esquina cuando un agente queda `blocked`, y cuando termina sin que lo estés mirando. Sonidos generados, sin archivos. Fuera: MP3 propios.

- [x] Slice 13: Keyboard — qué hace la tecla Option
- [x] Slice 14: Alerts — sonidos y notas de los agentes

### Slice 15: visor de archivos dentro de Pulso (pedido en el chat, 2026-12-18)
* **Referencia:** `/Users/leonardo/.paseo/uploads/upload_1d966e87-15cc-435c-98b9-193e6176d8b4/image.png` y `upload_18239876-c036-4738-9b37-a34b7bc7cb37/image.png`.
* **Acceptance:** clic en el árbol o en la búsqueda abre el archivo en una pestaña del panel central; `.md` con `Preview`/`Source`; código con números de línea, colores y `Ln, Col`; solo lectura, hasta 1 MB; botón para abrir en el IDE.
* **Ajuste (2026-12-18):** el menú junto a `</>` elige dónde se abren los archivos: `Pulso` (por defecto) o un editor; `</>` abre la carpeta en el último editor elegido. Referencia: `upload_e4e4a533-aa4a-4129-8787-7958d5424c7c/image.png`.
* **Dependencias aprobadas:** `react-markdown` 10, `remark-gfm` 4.
* **Estado:** sin commit, encima del Slice 5 sin commit. Árbol solo Slice 5: `3ca5502c936bc9f7a6d259bb14dcfc260c0199c0`; Slice 5 + 15: `99f3a790077888d54841949137d6883c141f508f`. No mezclar en el mismo commit.

- [x] Slice 15: visor de archivos — pestañas, preview de Markdown y código con colores

### Slice 16: temas y fuentes del sistema (pedido en el chat, 2026-12-18)
* **Referencia:** `/Users/leonardo/.paseo/uploads/upload_df7cd85f-dc38-4328-bffb-60f097a1973c/image.png`.
* **Acceptance:** tarjetas `System`, `Light`, `Dark`, `Zinc`, `Midnight`, `Claude`, `Ghostty`, `Nikus`, `Pure black`; fuente y tamaño de interfaz, tamaño de contenido, fuente y tamaño de código; las listas muestran las fuentes instaladas (monoespaciadas primero para código). Los cuatro temas anteriores se reemplazan y lo guardado pasa al más parecido.
* **Risk:** low (preferencias de apariencia; la orden que lista fuentes no recibe datos).
* **Estado:** hecho, sin commit; vitest 350, cargo 146, build ok. Sin probar en la app real que una fuente instalada por el usuario se vea.
* **Árboles (para separar commits):** Slice 5 `3ca5502c936bc9f7a6d259bb14dcfc260c0199c0`; antes del Slice 16 (con 5b, 15 y su ajuste) `588e90120bf076b21c53f8f8e84b2977cad1ef51`; final `f0afaa135347815346357a2b4ac50d93e87babad`.

- [x] Slice 16: nueve temas y fuentes del sistema

### Review de Slices 5, 5b, 15 y 16 (2026-12-18): APROBADA
* **Diff juzgado:** `757d67e0210f114f51f2c507b9663b412c2de6a0` = árbol `f0afaa135347815346357a2b4ac50d93e87babad`. Para preparar el commit solo con lo aprobado: `git restore --source=f0afaa135347815346357a2b4ac50d93e87babad --staged -- .` (no cambia el árbol de trabajo).
* **Avisos sin arreglar (no bloquean):**
  1. Merge/pull puede pisar un archivo ignorado si un lado renombró su carpeta (`git_actions.rs:284-297`).
  2. La vista previa de Markdown se vuelve a analizar al volver a la ventana; un archivo grande congela la app (`FileView.tsx`, `MarkdownPreview.tsx`).
  3. Un Markdown con anidamiento extremo deja la ventana en blanco; falta un error boundary.
  4. `git rm --cached` de un submódulo o repositorio anidado se deshace al commitear (`git.rs:209-216`).
  5. Archivos creados con el diálogo de commit abierto aparecen marcados.
  6. `conflict-marker-size=32` o un merge driver propio que falle: se commitea sin resolver.
  7. Carpeta reemplazada por un symlink: no se puede commitear desde Pulso.
  8. Modo `system` guardado con tema oscuro Atom o Ink pasa a `Dark`.
* **Para decisión humana:** dependencias nuevas; `fs_read_file` lee cualquier ruta que pida la interfaz; las acciones de Git usan el shell de login y ejecutan hooks.

### Slice 17: menú de pestañas y nombres fijos (pedido en el chat, 2026-12-18)
* **Acceptance:** clic derecho en una pestaña con copiar id (o ruta), renombrar y cerrar a la izquierda, derecha, las demás o esta (`TabMenu.test.tsx`); las pestañas muestran `Terminal N` o el nombre puesto, nunca el título que mande la shell (`TerminalPane.test.tsx`).
* **Risk:** low.
* **Estado:** hecho, sin commit y SIN review; vitest 364, build ok. Sin probar en la app real que copie al portapapeles.

- [x] Slice 17: menú de pestañas y nombres fijos

### Slice 18: paneles del color del tema (pedido en el chat, 2026-12-18)
* **Acceptance:** los tres paneles tienen el mismo fondo en todos los temas (comprobado en navegador sin ventana: 0 de 8 temas con paneles distintos; antes 7).
* **Risk:** low (estilo). Archivos: `SidebarLeft.tsx`, `SidebarRight.tsx`, `ArchivedList.tsx`, `ChangesView.tsx`; no se cruzan con el Slice 17.
* **Estado:** hecho, sin commit y sin review; vitest 364, build ok.

- [x] Slice 18: paneles del color del tema

### Review de Slices 17 y 18 (2026-12-18): BLOQUEADA
* **Diff juzgado:** `f90f74191545d963d939044fe3c11aa70e845fad`. No commitear hasta corregir y revisar de nuevo.
* **CRITICAL (confirmado en navegador):** `NameField.tsx:29-32`: al confirmar con `Enter`, el foco vuelve a la terminal dentro de la misma pulsación y el `Enter` llega a la shell, que ejecuta lo escrito.
* **Avisos:** cierre múltiple sin confirmación (`TabMenu.tsx:34`); con interfaz a 20 px `Copy terminal id` se parte (`TabMenu.tsx:66`); las tarjetas de tema aún dibujan un lateral más oscuro (`ThemeSection.tsx:12`).

### Slice 17b: `Enter` al renombrar no llega a la shell
* **Scope:** `NameField.tsx`, `TabMenu.test.tsx`.
* **Risk:** low.
* **RED:** el `keydown` de `Enter` en el campo del nombre no queda cancelado.
* **GREEN:** `preventDefault()` para `Enter` y `Escape` antes de devolver el foco.
* **DoD:** `npm run test && npm run build`; repetir en navegador que no se envía nada al terminar de renombrar.
* **Estado:** hecho; RED `toHaveValue("")` falló antes del arreglo; vitest 365, build ok; en navegador no se envía nada. Falta `/review-audit`. Punto de retorno previo: árbol `cac25635356bb7bf8744af4cf34508bc5d6a252d`.

### Review de Slices 17, 17b y 18 (2026-12-18): APROBADA
* **Diff juzgado:** `75fd496fc18d16eac9bb0eb505cd55ae47b14d60`. Siguiente paso: `/commit` (18 puede ir aparte: sus 4 archivos no se cruzan con 17).
* **Avisos abiertos:** cierre múltiple sin confirmación; `Copy terminal id` se parte a 20 px; las tarjetas de tema dibujan un lateral más oscuro. Siguen los 8 de la review anterior.

* **Commit:** `0838c8e` (slices 17, 17b y 18), revisión `75fd496fc18d16eac9bb0eb505cd55ae47b14d60`.

## Slice 19: menú del workspace (pedido en el chat, 2026-12-19)

- [x] Clic derecho en un proyecto: copiar ruta/rama, renombrar, marcar como no leído, fijar, etiquetas (6 colores), abrir en el gestor de archivos, seleccionar varios (archivar), archivar con ⇧⌘⌫ (Linux Ctrl+⇧+⌫).
* **Scope:** `ContextMenu.tsx` y `NameField.tsx` (compartidos con las pestañas), `SidebarLeft/{WorkspaceMenu,LabelMenu,SelectionBar,WorkspaceGroup,WorkspaceList}.tsx`, `lib/{copy,labels,useContextMenu,useArchiveShortcut}.ts`, `useAppStore.ts`, `config.rs`, `ide.rs`.
* **Decisiones mías (no confirmadas):** etiquetas = colores fijos sin texto; "Select" solo archiva; el color del icono sale de la carpeta, así que renombrar no lo cambia.
* **Estado:** hecho, sin commit y SIN review. vitest 402, cargo 156, build y cargo check ok. Teclas probadas en Chromium (nada llega a la shell). No probado en la app real (WebKit, Finder, portapapeles, diálogo).
* **Puntos de retorno (git write-tree):** antes del Slice 6 `a26df4aeefec9579149c6a169d19594041a321d3`; tras él `8022b918c04e13340a5b80ad59c02657ca040b41`.

## Review de Slices 6 + 19 (contexto aparte, 2026-12-19): APROBADA
* Diff `5b5b213289bc35d0e623691a8bd8eb70881a44a4`, árbol `34c36ecbf247141ead83120e851a06d95c2e7f7c`. vitest 402, cargo 156.
* **Avisos abiertos (no corregidos):** (1) `ide.rs`: `.APP` en mayúsculas o un enlace a una `.app` se abriría como programa; (2) ⇧⌘⌫ archiva el proyecto de delante aunque haya el menú de otro abierto o se esté seleccionando; (3) fijar/desfijar despliega un proyecto plegado; (4) la marca de no leído del primer proyecto se pierde al arrancar; (5) Create PR no sube la rama si la remota se borró; y con base `develop` sin `origin/HEAD` no se desactiva; (6) `useBranch` duplica `useBranches`.

## Slice 20: integraciones GitHub y GitLab (pedido en el chat, 2026-12-19)

- [x] Settings → Integrations: estado, instalar y volver a comprobar; en un repositorio de GitLab, Create PR abre un merge request con `glab`.
* **Scope:** `gh.rs` pasa a `hosting.rs`; `ide.rs`, `lib.rs`, `Settings/{IntegrationSettings,ProviderIcon,controls}.tsx`, `SettingsDialog.tsx`, `CreatePrDialog.tsx`, `lib/tauri.ts`.
* **Risk:** high (acciones hacia fuera). **SIN review** y sin commit. vitest 410, cargo 160, build ok.
* **No probado:** `glab` no está instalado (opciones tomadas de docs.gitlab.com, tests con un `glab` falso); app real. GitLab se reconoce solo si el host de `origin` contiene "gitlab".
* **Commit por separado:** la parte aprobada es el árbol `34c36ecb`: `git read-tree 34c36ecbf247141ead83120e851a06d95c2e7f7c && git commit -m "..."` (solo toca el índice).

## Avisos 1-4 de la review corregidos (2026-12-19), SIN review
* (1) `.APP` y enlaces a una app se rechazan; (2) ⇧⌘⌫ no actúa con menú, ventana o selección abiertos, salvo en el menú del proyecto de delante; (3) fijar conserva el plegado; (4) la marca de no leído sobrevive al arranque. vitest 416, cargo 160, build ok.
* Siguen abiertos: (5) Create PR con la rama remota borrada o base sin `origin/HEAD`; (6) `useBranch` duplica `useBranches`.

## Commit (2026-12-19)
* `bc074a8 feat(git): open pull requests with gh from the Git menu`: árbol `34c36ecb`, el aprobado por la review (hash 5b5b2132). Gates sobre ese árbol: vitest 402, cargo test 156, build y cargo check ok. Sobre presupuesto: 1505 líneas (1395+, 110-), por Slices 6 y 19 entrelazados.
* Pendiente sin commit: Slice 20 (integraciones), arreglos de los avisos 1-4 y avisos 5-6 abiertos. Siguen en el árbol de trabajo, sin review.


## Review de Slice 20 + avisos 1-4 (sesión nueva, 2026-12-19): APROBADA
* Diff juzgado: `a0a414fbc188d2a9965f1327388498c57bbed53e`. vitest 416, cargo 160, build ok. Siguiente: `/commit`.
* Aviso abierto (7): `glab auth status` sin `--all` solo comprueba la instancia actual; con GitLab propio puede decir "Not connected" (`hosting.rs`, `connection`).
* Sin probar: `glab` real (código de salida de `auth status`, `mr create` sin prompts, versión con `--description-file`) y la app real.

## Slice 7: refresco automático (2026-12-19)
* **Estado:** hecho, sin commit y SIN review (Risk high). No probado en la app real.
* **Archivos:** `watch.rs`, `lib.rs`, `Cargo.toml`/`.lock`, `useWorkspaceWatch.ts`, `App.tsx`, `FileTree.tsx`, `useAppStore.ts`, `tauri.ts`.
* **Límites:** en un worktree o en una subcarpeta de un repo, `.git` queda fuera de la carpeta observada (un commit o checkout externo que no toque archivos no refresca); la vista de diff abierta y los resultados de búsqueda no se releen; en Linux sin probar.

## Slice 21: paneles divididos y maximizar (pedido en el chat, 2026-12-19)
- [x] Dividir a la derecha o abajo (`⋯`, ⌘\ y ⇧⌘\; Linux Ctrl+Shift+\ y Ctrl+Alt+\), cada panel con sus pestañas; maximizar cuando hay más de uno.
* **Risk:** high (sesiones de terminal: ninguna operación puede desmontarlas). Punto de retorno (Slice 7 sin commit): árbol `333f9ac65d811d6c9b52e0d5af861a12bf3bcf2c`.
* **Supuestos:** dividir abre una terminal nueva en el panel nuevo; un panel sin pestañas se cierra; el borde se arrastra; la disposición no se guarda; no se arrastran pestañas entre paneles.
* **Estado (2026-12-19):** hecho, sin commit y SIN review. vitest 446, build ok; diseño comprobado en Chromium sin ventana con el backend simulado. No probado en la app real.
* **Archivos:** `lib/{panes,usePaneShortcuts,agentAlerts}.ts`, `store/{arrange,useAppStore}.ts`, `TerminalPane/{PaneArea,PaneActions,PaneDivider,TabBar,TerminalPane,XtermView,useBarTabs}.tsx`, `ContextMenu.tsx` (el menú del panel abre hacia la izquierda). `useAppStore.ts` también tiene cambios del Slice 7.

## Review de Slices 7 + 21 (subagente en contexto limpio, 2026-12-19): BLOQUEADA
* Diff juzgado: `b5f4ba823b9dfb3492aa591236ae5512398b46d1`. vitest 446, cargo 170, build ok.
* **C1 (CRITICAL):** `PaneArea.tsx:38` se suscribe a todo el store y `MarkdownPreview` no usa `memo`: la vista previa se vuelve a analizar con cada cambio en disco o arrastre. Remedio: `memo` en `MarkdownPreview` y selectores en `PaneArea`; RED: `diskChanged()` no vuelve a pintar la vista previa.
* **Avisos:** (W1) `closeTab` de otro proyecto escribe `front` en el activo (no alcanzable desde la UI); (W2) `settle` demasiado grande; (W3) `useAppStore.ts` sin reindentar; (W4, comprobado en Chromium) al hacer clic en la barra de otro panel o en maximizar, el teclado se queda en el botón y no vuelve a la terminal.
* **Revisión humana:** dependencia `notify`; `watch_workspace` observa la ruta que pida la interfaz.
* **Previo:** `GitButton` e `IdeButton` comparten `key` en `TerminalPane.tsx`.
* **Arreglos (2026-12-19):** C1 y W4 corregidos, con RED antes (`memo`, selectores en `PaneArea`, la barra del panel no mueve el foco, `blur` de la terminal tapada). vitest 450, build ok; foco comprobado en Chromium. Diff actual `73fd99f57bd9a8ae2899db5d2c38d4f84df3975f`, SIN review.

## Review de Slices 7 + 21 (segundo subagente limpio, 2026-12-19): APROBADA
* Diff juzgado: `73fd99f57bd9a8ae2899db5d2c38d4f84df3975f`. vitest 450, cargo 170, build ok. Siguiente: `/commit`.
* **Avisos abiertos (confirmados):** (W1) elegir en el menú de una pestaña de otro panel deja el teclado en un panel y el foco marcado en otro; (W2) cerrar el menú `⋯` con Escape pierde el teclado; (W3) pulsar la barra ya no confirma el renombrado; (W4) pulsar o arrastrar el borde pierde el teclado; (W5) un refresco del observador puede descartar el de `run` y ofrecer `Commit` con datos viejos; (W6) `PaneArea` y `TabBar` superan 30 líneas. Siguen: `closeTab` de otro proyecto, tamaño de `settle`, sangría de `useAppStore.ts`, `key` repetida en `TerminalPane.tsx`.
