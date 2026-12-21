# Pulso — Máquinas remotas (SSH) y terminales persistentes

Pedido en el chat (2026-12-19). Plan anterior y sus avisos: `.tasks/fase-3.md`.

### Architecture & Context
* **Affected:** nuevo crate `src-tauri/daemon/` (`pulso-daemon`), `src-tauri/{Cargo.toml,tauri.conf.json}`, `src-tauri/src/{pty,lib,config,process,agents,hooks,hosting,ide,git_actions}.rs`, nuevos `src-tauri/src/{remote,machines}.rs`, `src/lib/tauri.ts`, `src/store/`, `src/components/{SidebarLeft,TerminalPane}/`, nuevo `.github/workflows/`....
* **Hoy:** `pty.rs` crea terminales locales; la interfaz solo conoce un `sessionId`, los eventos `pty-output:<id>` / `pty-exit:<id>` y `pty_write` / `pty_ack` / `pty_resize` / `pty_kill`. `XtermView` no necesita saber dónde corre la sesión. La app no compila en Windows.
* **Decidido:** un solo `core-daemon` para macOS, Linux y Windows (sin `tmux`). Windows se usa como app y como máquina remota.
* **Diseño:** `pulso-daemon` es una librería (núcleo PTY, buffer, protocolo, servidor) y un binario con `serve` (en segundo plano, instancia única) y `connect` (puente stdio↔socket; arranca `serve` si no corre). El cliente habla con él ejecutando un comando: `ssh <alias> pulso-daemon connect`. Sin puertos ni túneles. Tramas binarias `[longitud u32][tipo u8][datos]`, control en JSON.
* **Verify with:** `npm run test`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml --workspace`, `cargo check --manifest-path src-tauri/Cargo.toml --workspace`.
* **Baseline:** `Tests  450 passed (450)` (vitest); `test result: ok. 170 passed; 0 failed` (cargo), árbol en `d2648a2`.
* **Assumptions:**
  * La terminal local sigue como hoy (sin daemon).
  * En remoto solo hay terminales: `Files`, `Changes`, Git y detección de agentes quedan fuera.
  * Las terminales remotas se agrupan por máquina en la barra lateral y abren en la carpeta personal remota.
  * Cerrar la pestaña mata la sesión; cerrar la app o perder la red solo la desconecta. Al volver, `list` recupera las sesiones; la disposición de paneles no se guarda.
  * Autenticación: `ssh` del sistema con `BatchMode=yes` y `ConnectTimeout=10`; llaves y `ssh-agent`, nunca contraseñas. Un host desconocido no se acepta solo: se pide conectar una vez desde una terminal.
  * Historial: 1 MiB por sesión. Un cliente por sesión; el último en conectar gana.
  * Los binarios del daemon se compilan en GitHub Actions, van dentro de la app y se suben por SSH (sin descargas en el equipo remoto).
  * La app lee los alias `Host` de `~/.ssh/config` al ejecutarse y resuelve cada uno con `ssh -G`. Los tests usan un archivo falso; nunca el real.
* **Dependencias nuevas:** ninguna en los Slices 1–7. En los Slices 8 y 9, `windows-sys` e `interprocess` (tubería con nombre); versión a fijar al empezar el slice.
* **Branch:** `feature/maquinas-ssh`, desde `main` actualizado (crear antes de orquestar; nunca `main`).
* **Skills:** `testing` en todos; `security-audit` en 2–7 y 9; `impeccable` en 5 y 7; `diagnosing-bugs` en 8 y 9.
* **Presupuesto:** cada slice puede pasar de 400 líneas; se commitea por unidades y se revisa en contexto aparte los de riesgo alto.

### Slice 1: Núcleo PTY en su propio crate
* **Scope:** `src-tauri/Cargo.toml` (workspace), `daemon/{Cargo.toml,src/lib.rs,src/session.rs}`, `src/pty.rs`
* **Risk:** high (todas las terminales pasan por aquí)
* **Acceptance:** `Flow`, lectura, emisión y supervisión viven en `pulso-daemon` sin depender de Tauri → `cargo tree -p pulso-daemon` sin `tauri`; la app se comporta igual → los tests actuales de `pty.rs` pasan sin cambiar sus expectativas.
* **Compatibility:** `pty_spawn`/`write`/`ack`/`resize`/`kill`, eventos, shell configurada, agentes y contrapresión → tests de `pty.rs` y `agents.rs` antes y después.
* **Release rollback:** `git revert`; no hay datos.
* **Edge cases:** shell inexistente → aviso y shell por defecto; `cwd` inexistente → `Err`; id repetido → `Err`; matar durante una ráfaga → sin bloqueo; `kill` de id desconocido → `Err`.
* **RED:** test en `daemon/src/session.rs` que abre una sesión sin Tauri (`cannot find type Sessions`).
* **GREEN:** mover, no reescribir; `pty.rs` queda como adaptador Tauri.
* **DoD:** `cargo test --manifest-path src-tauri/Cargo.toml --workspace`

### Slice 2: Buffer, protocolo y sesiones que sobreviven al cliente
* **Scope:** `daemon/src/{ring,protocol,server}.rs`
* **Risk:** high (concurrencia e interfaz pública entre cliente y daemon)
* **Acceptance:** `create`, `attach`, `detach`, `write`, `ack`, `resize`, `list`, `kill`; cerrar la conexión deja el proceso vivo y al volver a `attach` llega el historial y después lo nuevo, sin huecos ni repetidos → tests sobre un socket temporal. El saludo lleva la versión del protocolo; una distinta se rechaza con mensaje.
* **Compatibility:** contrapresión como hoy con cliente; sin cliente el proceso nunca se bloquea → tests.
* **Release rollback:** `git revert`; aún no lo usa nadie.
* **Edge cases:** trama mayor que el límite → se corta la conexión sin reservar memoria; trama truncada; segundo cliente en la misma sesión → desplaza al primero; `attach` a sesión terminada → recibe historial y `exit`; 1 MiB superado → queda lo último.
* **RED:** `ring.rs` y `server.rs` (`cannot find function`, `cannot find type Ring`).
* **GREEN:** un hilo por conexión; el registro de sesiones es el único estado compartido.
* **DoD:** `cargo test --manifest-path src-tauri/Cargo.toml -p pulso-daemon`

### Slice 3: Binario `serve` / `connect` en macOS y Linux
* **Scope:** `daemon/src/{main,serve,connect}.rs`
* **Risk:** high (proceso en segundo plano)
* **Acceptance:** `connect` arranca `serve` si falta; matar `connect` no mata `serve` ni las sesiones; dos `connect` a la vez dejan un solo `serve`; socket en carpeta `0700` → tests con el binario real.
* **Release rollback:** `pulso-daemon stop` y `git revert`.
* **Edge cases:** socket huérfano tras un apagado → se recupera; carpeta con permisos abiertos → se niega a arrancar; `HOME` sin permiso de escritura → error claro; ruta de socket demasiado larga; `stop` con sesiones vivas → las cierra y sale.
* **RED:** `daemon/tests/persistence.rs` (binario sin subcomandos).
* **GREEN:** `std::os::unix::net`; `serve` en su propio grupo de procesos y sin stdio.
* **DoD:** `cargo test --manifest-path src-tauri/Cargo.toml -p pulso-daemon`

### Slice 4: Cliente de sesiones remotas en la app
* **Scope:** `src/remote.rs`, `src/pty.rs`, `lib.rs`, `src/lib/tauri.ts`
* **Risk:** high (concurrencia y procesos hijos)
* **Acceptance:** una sesión remota responde a los mismos comandos y eventos que una local; si el transporte muere, reintenta con espera creciente (1 s → 30 s) y al volver restaura el historial → tests con `pulso-daemon connect` local como transporte. Al salir de la app no queda ningún hijo → test.
* **Compatibility:** las terminales locales no cambian → tests actuales.
* **Release rollback:** `git revert`.
* **Edge cases:** transporte que no contesta → límite de tiempo, la interfaz no se bloquea; `write` mientras reconecta → `Err`, no se encola; salida duplicada tras reconectar → la terminal se limpia antes del historial; cerrar la pestaña desconectado → se mata al reconectar; versión de daemon distinta → estado con el motivo.
* **RED:** tests en `remote.rs` (`cannot find type Remote`).
* **GREEN:** el transporte es una orden (`Command`) con el `Running` existente para cerrarla.
* **DoD:** `cargo test --manifest-path src-tauri/Cargo.toml --workspace`

### Slice 5: `Settings → Machines` y conexión SSH
* **Scope:** `machines.rs`, `config.rs`, `lib.rs`, `Settings/{MachinesSettings,AddMachineDialog}.tsx`, `SettingsDialog.tsx`, store, `persistence.ts`, `tauri.ts`
* **Risk:** high (ejecuta `ssh` y guarda configuración)
* **Acceptance:** `This computer` siempre conectada; máquinas con estado `Connected` / `Reconnecting` / `Disconnected`; `Add a machine` lista los alias y admite `user@host` y puerto; se valida la conexión antes de guardar → tests de UI y de `machines.rs` con un `ssh` falso.
* **Compatibility:** un `config.json` sin `machines` carga igual → test antes y después.
* **Release rollback:** `git revert`; el campo sobrante se ignora al cargar.
* **Edge cases:** destino que empieza por `-` o con espacios → rechazado; `Host *` y patrones → no se listan; `Include` en la configuración; sin archivo de configuración → solo el campo manual; máquina repetida → aviso.
* **RED:** `machines.rs` (`cannot find function aliases`), `MachinesSettings.test.tsx`.
* **GREEN:** `ssh -o BatchMode=yes -o ConnectTimeout=10 -- <destino>`, sin shell local.
* **DoD:** `npm run test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml --workspace`

### Slice 6: Compilar el daemon e instalarlo en la máquina remota
* **Scope:** `.github/workflows/daemon.yml`, `tauri.conf.json` (recursos), `machines.rs`, `AddMachineDialog.tsx`
* **Risk:** high (sube y ejecuta un binario en otro equipo)
* **Acceptance:** CI produce binarios Linux x86_64/aarch64 (musl) y macOS; la app detecta sistema y arquitectura, ofrece `Install`, sube el binario a `~/.pulso/bin`, comprueba su SHA-256 y versión → tests con `ssh` falso; prueba real contra colima.
* **Compatibility:** actualizar el daemon no mata sesiones vivas sin avisar.
* **Release rollback:** `Remove` borra `~/.pulso` en remoto tras confirmar; `git revert`.
* **Edge cases:** arquitectura no soportada → mensaje; disco lleno o subida cortada → no queda un binario a medias; suma distinta → se borra y falla; daemon antiguo corriendo; `~/.pulso/bin` sin permiso de ejecución.
* **RED:** `machines.rs` (`cannot find function install`).
* **GREEN:** subida por stdin de `ssh` a un temporal y `mv` atómico.
* **DoD:** `cargo test --manifest-path src-tauri/Cargo.toml --workspace` y el workflow en verde.

### Slice 7: Terminales remotas en la interfaz
* **Scope:** store, `persistence.ts`, `SidebarLeft/`, `TerminalPane/{TabBar,PaneArea}.tsx`, `tauri.ts`
* **Risk:** high (cerrar mata procesos en otro equipo)
* **Acceptance:** `+` permite elegir máquina; la barra agrupa por máquina; al reabrir la app vuelven las sesiones vivas con su salida; prueba real: `top` y un build largo sobreviven a cerrar la app y cortar la red → tests de UI y guion manual contra colima.
* **Compatibility:** pestañas, paneles y workspaces locales igual → tests actuales.
* **Release rollback:** `git revert`; las sesiones remotas siguen vivas y se cierran con `pulso-daemon stop`.
* **Edge cases:** máquina borrada con sesiones abiertas → pide confirmación y desconecta; máquina inalcanzable al arrancar → no retrasa la app; sesión terminada mientras estaba cerrada → se marca como salida; dos apps sobre la misma sesión → la anterior lo muestra; `Home` sin máquinas → interfaz como hoy.
* **RED:** tests del store y `RemoteTerminals.test.tsx`.
* **GREEN:** `TerminalTab` gana `machineId` opcional.
* **DoD:** `npm run test && npm run build && cargo test --manifest-path src-tauri/Cargo.toml --workspace`

### Slice 8: La app funciona en Windows
* **Scope:** `process.rs`, `pty.rs`, `agents.rs`, `hooks.rs`, `hosting.rs`, `ide.rs`, `git_actions.rs`, `fonts.rs`, rutas con `\` en `src/`, `.github/workflows/app.yml`
* **Risk:** high (procesos, rutas y shell)
* **Acceptance:** `cargo test` y `npm run test` en verde en CI para Windows, Linux y macOS; en un Windows real: abrir terminal, `Files`, `Changes`, commit y conectar a una máquina remota.
* **Compatibility:** macOS y Linux igual → misma batería antes y después.
* **Release rollback:** `git revert`.
* **Edge cases:** ruta con letra de unidad y espacios; `git`, `gh` y `ssh` como `.exe` en `PATH`; cerrar la app mata el árbol de procesos; detección de agentes no disponible → sin error; OpenSSH sin `ControlMaster`.
* **RED:** el workflow de Windows falla al compilar (`std::os::unix`).
* **GREEN:** lo específico de cada sistema, detrás de `cfg` en `process.rs` y `pty.rs`.
* **DoD:** workflow en verde en los tres sistemas y el guion manual en Windows.

### Slice 9: Windows como máquina remota
* **Scope:** `daemon/src/{serve,connect}.rs`, `machines.rs`, workflow del daemon
* **Risk:** high
* **Acceptance:** **primero una prueba en un Windows real**: un `serve` lanzado desde una sesión SSH sobrevive al corte (tarea programada o servicio). Después, instalar, abrir y recuperar una terminal desde la app.
* **Compatibility:** remotos macOS y Linux sin cambios.
* **Release rollback:** quitar la tarea o el servicio, borrar `%USERPROFILE%\.pulso`, `git revert`.
* **Edge cases:** sin permisos de administrador; shell remota `cmd` o PowerShell; reinicio del equipo; tubería accesible por otro usuario → denegada; antivirus que bloquea el binario.
* **RED:** la prueba de persistencia en Windows falla.
* **GREEN:** tubería con nombre restringida al usuario.
* **DoD:** guion manual en Windows y workflow en verde.

### Checklist
- [x] Slice 1: núcleo PTY en `pulso-daemon` — terminal local idéntica
- [x] Slice 2: buffer y protocolo — la sesión sobrevive al cliente
- [x] Slice 3: `serve` / `connect` — persistencia con el binario real
- [x] Slice 4: cliente remoto — reconexión con backoff, sin hijos huérfanos
- [x] Slice 5: `Settings → Machines` — agregar y validar por SSH
- [x] Slice 6: compilar e instalar el daemon — probado contra colima
- [x] Slice 7: terminales remotas en la interfaz — sobreviven a cerrar la app
- [ ] Slice 8: app en Windows — CI en tres sistemas
- [ ] Slice 9: Windows como máquina remota — persistencia probada en real

## Slice 1 (2026-12-19)
* **Estado:** hecho, sin commit, SIN review (Risk high). RED: `cannot find type Sessions`. GREEN: 170 (app) + 1 (daemon), `cargo check --workspace` sin warnings.
* **Cambio en tests:** en `pty.rs` solo el ayudante `channel()` (la regla de huérfanos impide implementar `PtySink` sobre un canal); ninguna expectativa.
* **Tamaño:** unas 900 líneas en bruto, casi todas movidas de `pty.rs` a `daemon/src/session.rs`.

## Review de Slice 1 (subagente limpio, 2026-12-19): APROBADA
* Diff juzgado: `9c17953181c64f67c4b5a4bd14c92c46cded62a3`. cargo: 170 (app) + 1 (daemon). Siguiente: `/commit`.
* **Avisos:** (A1) sin `--workspace`, `cargo test` omite el crate: añadir `default-members = [".", "daemon"]`; (A2) el crate exporta de más (`READ_SIZE`, `MAX_BATCH`, `HIGH_WATERMARK`, `pub use session::*`): mover los tests de contrapresión al daemon. Hacer ambos en el Slice 2.
* **Revisión humana:** `unsafe` en `session.rs` (movido sin cambios); workspace y dependencia por ruta.
* **Previo:** `Sessions::spawn` unas 66 líneas; comentario sobre eventos de Tauri en `session.rs`.

## Slice 2 (2026-12-19)
* **Estado:** hecho, sin commit, SIN review (Risk high). RED: `cannot find type Ring` / `Server`. GREEN: 18 (daemon, 6 corridas iguales) + 167 (app), `cargo check --workspace` sin warnings.
* **Fuera del Scope:** `session.rs` (`Sessions::watch`, `write` acepta bytes), `Cargo.toml` (`default-members`, `serde`), 3 tests de contrapresión mudados de `pty.rs` (avisos A1 y A2 del Slice 1, cerrados).
* **Tamaño:** unas 1.200 líneas; un solo commit (la unidad A sola deja `Ring` sin usar, con warnings).
* **Para Slice 3:** el daemon debe quitar `hooks::MARKER` del entorno de sus sesiones (hoy lo heredaría si se arranca desde una terminal de Pulso).
* **Para Slice 4:** partir escrituras mayores que `MAX_FRAME` (256 KiB). Una conexión medio abierta deja el proceso en pausa hasta el siguiente `attach`. El historial recortado puede empezar a mitad de una secuencia de escape.

## Review de Slice 2 (subagente limpio, 2026-12-19): BLOQUEADA
* Diff juzgado: `26bf187ea5efc6bc832bca06b6fdfd1762347bfe`. cargo: 167 (app) + 18 (daemon). Arreglar con `/orchestrate` Slice 2 y revisar de nuevo.
* **C1 (crítico):** `delivered` borra la sesión terminada al encolar el `exit`, no al recibirlo: se pierde salida y estado. Quitar `delivered` y `retain`; la sesión terminada dura hasta `Kill`.
* **W1:** id sin límite de largo (>255 enmudece la conexión): limitar en `create` y cerrar la conexión si falla `send`.
* **W2:** `connection()` puede colgarse en `join` si queda un `Client` en un hub fuera del mapa: `take()` en `exit`; no guardar cliente al adjuntar una terminada.
* **W3:** el cliente no distingue historial de salida viva: enviar `Attached { id, history }` antes del historial.
* **W4:** carrera `Kill`/`Create` con el mismo id: mantener el lock de `hubs` durante `sessions.kill`; sacar `kill` de `answer` (>30 líneas).
* **W5:** los tests del daemon usan `$SHELL` del usuario: pasar la shell al construir `Server` y usar `/bin/sh`.
* **Revisión humana:** deserialización en `protocol.rs`; `serde`, `serde_json` y `default-members`.

## Arreglos del review de Slice 2 (2026-12-19)
* **Hecho:** C1, W1–W5. RED: 5 tests fallando por comportamiento; GREEN: 22 (daemon, 6 corridas) + 167 (app), check sin warnings. Sin commit; falta review nueva.
* **W4** sin test (carrera no determinista): arreglada manteniendo el lock.
* **Cambios de protocolo:** `Notice::Attached { id, history }`; la sesión terminada dura hasta `Kill`; id de 1 a 64.
* **Para Slice 4:** enviar `Kill` al cerrar la pestaña de una sesión terminada; no confirmar (`ack`) ni responder los `history` bytes; tras `Exit`, `ack`/`resize` devuelven `not attached`.
* **Copia previa a los arreglos:** scratchpad `slice2-pre-fix/`.

* **Autorizado por el usuario (2026-12-19):** review por bloques (2 · 3+4 · 5+6 · 7 · 8+9); un commit por slice sin preguntar, sin push.

## Commits (2026-12-19)
* Slice 2 `79daa7a` (review aprobada) · aviso de `Exit` tardío `f90a158` · Slice 3 commiteado (sin review; va en el bloque 3+4).

## Slices 3 y 4 (2026-12-19)
* **Commits:** `661247f` (Slice 3), Slice 4 a continuación. Pendiente: review del bloque 3+4 (`git diff 79daa7a..HEAD`).
* **Desviaciones:** la reconexión vive en `daemon/src/client.rs` (probada con el binario real); cada terminal remota usa su propio proceso `ssh`; historial por evento `pty-history`.
* **Para Slice 7:** `onPtyLink` y `machine` en `ptySpawn` (TS) aún no existen.
* **Para Slice 6:** el binario remoto se espera en `.pulso/bin/pulso-daemon`.

## Review del bloque 3+4 (2026-12-19): APROBADA tras un arreglo
* Primera pasada BLOQUEADA (kill perdido al cerrar mientras conectaba; historial lento cortado). Arreglo `ff8d315`, review nueva APROBADA.
* **Pendiente (Slice 7, antes de exponer remotas en la UI):** `kill` durante el backoff tarda hasta 30 s; salir justo tras cerrar puede dejar viva la sesión remota.
* **Siguiente:** `/orchestrate` Slices 5 y 6, luego review del bloque. Pedir permiso antes de usar colima.

## Slices 5 y 6 (2026-12-19)
* **Commits:** `4afc490` (Slice 5) y Slice 6 a continuación. Pendiente: review del bloque (`git diff ff8d315..HEAD`).
* **Slice 6 SIN cerrar:** falta el workflow en verde (requiere push autorizado) y la prueba contra colima (requiere permiso). Los binarios van en `src-tauri/daemon-bin/<sistema>/`; la versión del crate debe subir para que la app detecte un daemon viejo.
* **Desviaciones:** `Reconnecting` en Machines llega con el Slice 7; sin campo de llave (la resuelve `~/.ssh/config`).

## Review del bloque 5+6 (2026-12-19): APROBADA (diff `a3436a89`)
* **Avisos, para corregir junto al Slice 7:**
  1. `install` no comprueba la versión del binario subido (un `daemon-bin/` viejo queda `Outdated` para siempre).
  2. `explain` aconseja sobre llaves ante cualquier "Permission denied": buscar `Permission denied (`.
  3. Instalar/desinstalar guarda el estado en la tarjeta: al cerrar Settings se puede desinstalar durante una subida; Remove sigue activo.
  4. `collect` anida 4 niveles. Sin probar: un `Host` con `RemoteCommand` rompería los comandos (añadir `-o RemoteCommand=none`).
* **Para cerrar el Slice 6:** push (autorización) → workflow en verde → binarios a `daemon-bin/` → prueba en colima (permiso).

* **2026-12-19:** push autorizado. Workflow `50492146190`: tests y build OK en Linux x86_64/aarch64 y macOS arm64; `macos-x86_64` falló al subir el artefacto (red), relanzado.
* Workflow `50492146190` en verde en los 4 sistemas; binarios descargados en `src-tauri/daemon-bin/`. Falta la prueba en colima (permiso).
* **Slice 6 cerrado (2026-12-19):** prueba contra colima (Ubuntu aarch64) OK con el código de la app y una prueba temporal, no commiteada: instalar (modos 700), cortar el transporte y reconectar con la misma shell, reinstalar con sesión viva, desconectar sin que muera, desinstalar sin dejar procesos. El corte fue matar el cliente ssh, no una caída de red.

## Slice 7 (2026-12-19): implementado, SIN cerrar
* **Commits (sin push):** `b104fad` (avisos 5+6), `cc77b8c` (cliente), `29ef6cb` (interfaz), `bd4ed65` (test intermitente), `bc61600` (avisos del review 7).
* **Review del bloque 7:** APROBADA sobre `c57e034..29ef6cb`; `bd4ed65` y `bc61600` son posteriores y no tienen review.
* **Desviación:** la máquina hace de grupo (`tab.workspaceId` = id de máquina) en lugar de `TerminalTab.machineId`.
* **Falta:** prueba manual en la app (`top` y un build sobreviven a cerrar la app y cortar la red). Después, push y merge; Windows (8 y 9) en otro PR.
* **Sin resolver:** cerrar una pestaña con la máquina inalcanzable y salir deja la sesión viva allí (reaparece al volver).
* **Prueba manual del usuario (2026-12-19, colima):** añadir máquina, `Install`, terminal remota con `top`, cerrar la app y reabrir: la sesión volvió con `top` corriendo. Arreglado en la prueba: botón de Git sobrante (`9dab8a4`). Sin probar en la app: corte de red.

## Encargo para la última sesión (pedido 2026-12-19)
* Corregir todo lo de Linux y Windows y generar instaladores: `.exe` (Windows) y `.tar.gz` (Linux), añadidos al workflow `release`.
* **Orden:** 1) compilar y probar la app en Linux (hoy sin comprobar); 2) Slice 8, app en Windows; 3) Slice 9, Windows como máquina remota; 4) instaladores en el release.
* **Notas:** el bundler de Tauri no genera `.tar.gz`, se empaqueta en el workflow (ofrece `.deb`, `.rpm`, AppImage). Probar de verdad exige un Linux con escritorio y un Windows.

## Slice 8, parte 1 (2026-12-19)
* Rama `feature/linux-y-windows` desde `main`. `7010e43`: `.github/workflows/app.yml` (tests y build en Linux, Windows, macOS). Sin push: falta autorización para ver el primer resultado (RED esperado en Windows).

## Estado 2026-12-19 (rama `feature/linux-y-windows`, con push, sin PR)
* CI `app` verde en Linux, Windows y macOS; `release` genera dmg, exe (NSIS) y tar.gz sin publicar (run 50512964701).
* Slice 8 sigue abierto: probar en Windows y Linux reales; tests de la app en Windows (hoy solo build + tests del daemon); detección de agentes en Windows; fuentes del sistema en Windows.
* Slice 9 sin empezar: requiere un Windows real.
* Test intermitente en Linux: `a_claude_session_that_reports_blocked_is_listed_as_blocked` (falló 1 vez, pasó al repetir).
