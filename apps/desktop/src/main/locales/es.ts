export const ES_MESSAGES: Record<string, string> = {
  Edit: "Edición",
  Undo: "Deshacer",
  Redo: "Rehacer",
  Cut: "Cortar",
  Copy: "Copiar",
  Paste: "Pegar",
  "Paste and Match Style": "Pegar y adaptar estilo",
  Delete: "Eliminar",
  "Select All": "Seleccionar todo",
  Speech: "Voz",
  "Start Speaking": "Iniciar locución",
  "Stop Speaking": "Detener locución",
  Window: "Ventana",
  Minimize: "Minimizar",
  Zoom: "Zoom",
  "Close Window": "Cerrar ventana",
  Close: "Cerrar",
  "Bring All to Front": "Traer todo al frente",
  Go: "Ir",
  Help: "Ayuda",
  "Local server is unavailable": "El servidor local no está disponible",
  "Enter a valid http:// or https:// address.":
    "Introduce una dirección http:// o https:// válida.",
  "That address redirects elsewhere. Enter the final Taskilo server address.":
    "Esa dirección redirige a otro lugar. Introduce la dirección final del servidor de Taskilo.",
  "The server answered with HTTP {status}.": "El servidor respondió con HTTP {status}.",
  "That address did not respond like a Taskilo server.":
    "Esa dirección no respondió como un servidor de Taskilo.",
  "Run Taskilo without Docker?": "¿Usar Taskilo sin Docker?",
  "Your bots and data move over. Docker is stopped, not removed.":
    "Tus bots y datos se trasladan. Docker se detiene, no se elimina.",
  Move: "Mover",
  "Keep Docker": "Mantener Docker",
  "The server page did not become ready.": "La página del servidor no llegó a estar lista.",
  "Could not open that server. {detail}": "No se pudo abrir ese servidor. {detail}",
  "Could not open that server. Renderer stopped. The previous instance was restored for the next launch.":
    "No se pudo abrir ese servidor. El renderizador se detuvo. Se restauró la instancia anterior para el próximo inicio.",
  "Could not open that server. Renderer stopped.":
    "No se pudo abrir ese servidor. El renderizador se detuvo.",
  "Mac app control": "Control de apps del Mac",
  "Restart Taskilo to finish setup": "Reinicia Taskilo para finalizar la configuración",
  "Set up Mac app control": "Configurar el control de apps del Mac",
  "Commands already work. To use apps, allow Accessibility and Screen Recording for Taskilo in System Settings, then restart Taskilo.":
    "Los comandos ya funcionan. Para usar apps, permite a Taskilo acceder a Accesibilidad y Grabación de pantalla en Ajustes del Sistema y reinicia Taskilo.",
  "Restart Taskilo": "Reiniciar Taskilo",
  "Not Now": "Ahora no",
  "Open System Settings": "Abrir Ajustes del Sistema",
  "Could not reconnect to the saved server. {detail}":
    "No se pudo volver a conectar con el servidor guardado. {detail}",
  "Header name": "Nombre del encabezado",
  Value: "Valor",
  "Remove header": "Eliminar encabezado",
  "Getting ready…": "Preparando…",
  "Downloading Taskilo…": "Descargando Taskilo…",
  "Starting Taskilo…": "Iniciando Taskilo…",
  "Almost ready…": "Casi listo…",
  "Taskilo is ready.": "Taskilo está listo.",
  "{size} downloaded": "{size} descargados",
  Continue: "Continuar",
  "Check again": "Volver a comprobar",
  Retry: "Reintentar",
  "{done} of {total}": "{done} de {total}",
  "Starting {app}…": "Iniciando {app}…",
  "Taskilo needs Docker to run on this computer.":
    "Taskilo necesita Docker para ejecutarse en esta computadora.",
  "Taskilo needs Docker Desktop to run on this computer.":
    "Taskilo necesita Docker Desktop para ejecutarse en esta computadora.",
  "Docker is installed, but Docker Compose is missing. Install Docker Desktop or the docker-compose-plugin.":
    "Docker está instalado, pero falta Docker Compose. Instala Docker Desktop o docker-compose-plugin.",
  "Could not check Docker Compose. Check the output below, then retry.":
    "No se pudo comprobar Docker Compose. Revisa la salida de abajo y vuelve a intentarlo.",
  "Docker is taking too long to respond. Check Docker and try again.":
    "Docker tarda demasiado en responder. Revisa Docker y vuelve a intentarlo.",
  "Docker is installed but not running. Start the Docker service to continue.":
    "Docker está instalado pero no se está ejecutando. Inicia el servicio de Docker para continuar.",
  "Docker is installed but not running. Open it to continue.":
    "Docker está instalado pero no se está ejecutando. Ábrelo para continuar.",
  "Download Docker Desktop": "Descargar Docker Desktop",
  "Install Docker": "Instalar Docker",
  "Docker Desktop is a free app that runs Taskilo in the background. Install it and open it once.":
    "Docker Desktop es una app gratuita que ejecuta Taskilo en segundo plano. Instálala y ábrela una vez.",
  "Install Docker Engine and start it.": "Instala Docker Engine e inícialo.",
  "Connecting…": "Conectando…",
  "Could not save that address.": "No se pudo guardar esa dirección.",
  "Could not save that address. Try again.":
    "No se pudo guardar esa dirección. Inténtalo de nuevo.",
  "Could not follow the local stack. Try again.":
    "No se pudo seguir el stack local. Inténtalo de nuevo.",
  "Could not start the local stack. Try again.":
    "No se pudo iniciar el stack local. Inténtalo de nuevo.",
  "Enter a server address first.": "Primero introduce la dirección de un servidor.",
  "Invalid custom headers": "Encabezados personalizados no válidos",
  "Checking…": "Comprobando…",
  "Taskilo answered at {url}.": "Taskilo respondió en {url}.",
  "Could not reach that address.": "No se pudo acceder a esa dirección.",
  "Could not run the connection check. Try again.":
    "No se pudo comprobar la conexión. Inténtalo de nuevo.",
  "Setup bridge unavailable.": "El puente de configuración no está disponible.",
  "Setup could not start. Quit Taskilo and try again.":
    "No se pudo iniciar la configuración. Sal de Taskilo e inténtalo de nuevo.",
  "A sign-in attempt is already active. Cancel it and retry.":
    "Ya hay un inicio de sesión en curso. Cancélalo y vuelve a intentarlo.",
  "Could not open browser sign-in. Close other sign-in attempts and retry.":
    "No se pudo abrir el inicio de sesión en el navegador. Cierra los otros intentos de inicio de sesión y vuelve a intentarlo.",
  "Timed out reaching that address.": "Se agotó el tiempo al intentar acceder a esa dirección.",
  "Nothing is listening at that address yet.": "Todavía no hay nada escuchando en esa dirección.",
  "That host could not be found.": "No se encontró ese host.",
  "The server's HTTPS certificate was rejected.": "Se rechazó el certificado HTTPS del servidor.",
  "Enter a server address.": "Introduce la dirección de un servidor.",
  "A connection attempt is already running.": "Ya hay un intento de conexión en curso.",
  "Enter a valid server address. Public servers require HTTPS; a new local instance must use localhost.":
    "Introduce una dirección de servidor válida. Los servidores públicos requieren HTTPS; una nueva instancia local debe usar localhost.",
  "The app-managed Taskilo services are not ready. Retry setup.":
    "Los servicios de Taskilo que administra la app no están listos. Vuelve a intentar la configuración.",
  "Could not open that server. The previous instance was left unchanged.":
    "No se pudo abrir ese servidor. La instancia anterior no se modificó.",
  "Could not save setup. The previous instance was restored.":
    "No se pudo guardar la configuración. Se restauró la instancia anterior.",
  "Connected, but could not save setup for the next launch. Try Continue again.":
    "Se conectó, pero no se pudo guardar la configuración para el próximo inicio. Vuelve a pulsar Continuar.",
  "Allow local computer access?": "¿Permitir el acceso a la computadora local?",
  "Allow bots to use this computer?": "¿Permitir que los bots usen esta computadora?",
  Cancel: "Cancelar",
  Allow: "Permitir",
  "Bots on {host} can run commands, read and change files, and launch apps with your account’s permissions. You can revoke access in Settings.":
    "Los bots de {host} pueden ejecutar comandos, leer y cambiar archivos y abrir apps con los permisos de tu cuenta. Puedes revocar el acceso en Configuración.",
  "Local computer access requires an app-managed local instance.":
    "El acceso a la computadora local requiere una instancia local administrada por la app.",
  "Bots on this local instance can run commands, read and change files, and launch apps with your account’s permissions. You can revoke access from the app menu.":
    "Los bots de esta instancia local pueden ejecutar comandos, leer y cambiar archivos y abrir apps con los permisos de tu cuenta. Puedes revocar el acceso desde el menú de la app.",
  "This user cannot access Docker. Add it to the docker group (sudo usermod -aG docker $USER), then sign out and back in.":
    "Este usuario no puede acceder a Docker. Agrégalo al grupo docker (sudo usermod -aG docker $USER) y luego cierra sesión y vuelve a iniciarla.",
  "The start was interrupted. Retry to continue.":
    "Se interrumpió el inicio. Vuelve a intentarlo para continuar.",
  "Could not stop the local stack. Check that Docker is running, then try again.":
    "No se pudo detener el stack local. Comprueba que Docker esté en funcionamiento e inténtalo de nuevo.",
  "Could not prepare the local stack. Retry.":
    "No se pudo preparar el stack local. Vuelve a intentarlo.",
  "Downloading Taskilo failed. Check the internet connection, then retry.":
    "No se pudo descargar Taskilo. Revisa la conexión a internet y vuelve a intentarlo.",
  "Taskilo services did not start. Check the output below, then retry.":
    "Los servicios de Taskilo no se iniciaron. Revisa la salida de abajo y vuelve a intentarlo.",
  "The computer runtime already running is too old. Update or quit it, then retry.":
    "El entorno de ejecución de computadoras que ya está en marcha es demasiado antiguo. Actualízalo o ciérralo y vuelve a intentarlo.",
  "Could not move your data from Docker. Check the output below, then retry.":
    "No se pudieron mover tus datos desde Docker. Revisa la salida de abajo y vuelve a intentarlo.",
  "The stack started but the web app did not answer. Retry, and check the output below.":
    "El stack se inició, pero la app web no respondió. Vuelve a intentarlo y revisa la salida de abajo.",
  "Your Taskilo data is in a different computer runtime. Quit the one running, then retry.":
    "Tus datos de Taskilo están en otro entorno de ejecución de computadoras. Cierra el que está en marcha y vuelve a intentarlo.",
  "Quit and Stop Bots": "Salir y detener bots",
  "Automatic updates are turned off for this install.":
    "Las actualizaciones automáticas están desactivadas en esta instalación.",
  "Automatic updates only run in an installed build.":
    "Las actualizaciones automáticas solo funcionan en una versión instalada.",
  "No desktop releases are published for this build yet.":
    "Todavía no hay versiones de escritorio publicadas para esta compilación.",
  "Move Taskilo to Applications to install updates.":
    "Mueve Taskilo a Aplicaciones para instalar actualizaciones.",
  "Free up disk space to install updates.":
    "Libera espacio en el disco para instalar actualizaciones.",
  "This update could not be verified. Reinstall Taskilo from a trusted download.":
    "No se pudo verificar esta actualización. Vuelve a instalar Taskilo desde una descarga de confianza.",
  "The update could not be completed. Try again later.":
    "No se pudo completar la actualización. Inténtalo de nuevo más tarde.",
  "Could not reach the update server.": "No se pudo conectar con el servidor de actualizaciones.",
  "The window closed before the app loaded.": "La ventana se cerró antes de que cargara la app.",
  "Renderer stopped after load.": "El renderizador se detuvo después de cargar.",
  "Downloading Taskilo {version}…": "Descargando Taskilo {version}…",
  "Taskilo {version} is ready to install.": "Taskilo {version} está listo para instalarse.",
  Restart: "Reiniciar",
  Later: "Más tarde",
  "Could not install the update.": "No se pudo instalar la actualización.",
  "Could not check for updates.": "No se pudieron buscar actualizaciones.",
  "Taskilo is up to date.": "Taskilo está actualizado.",
  "Version {version}": "Versión {version}",
  "Checking for Updates…": "Buscando actualizaciones…",
  "Downloading Update…": "Descargando actualización…",
  "Restart to Update…": "Reiniciar para actualizar…",
  "Check for Updates…": "Buscar actualizaciones…",
  "Computer Access…": "Acceso a la computadora…",
  "Revoke Local Computer Access": "Revocar el acceso a la computadora local",
  "Settings…": "Configuración…",
  "Change Taskilo Server…": "Cambiar servidor de Taskilo…",
  "New…": "Nuevo…",
  "New Group Chat": "Nuevo chat grupal",
  "Connect Apps…": "Conectar apps…",
  "Keyboard Shortcuts": "Atajos de teclado",
  "Find…": "Buscar…",
  "Search Bots…": "Buscar bots…",
  Back: "Atrás",
  Forward: "Adelante",
  "Next Bot": "Bot siguiente",
  "Previous Bot": "Bot anterior",
  "Command Menu…": "Menú de comandos…",
  View: "Visualización",
  "Toggle Sidebar": "Mostrar u ocultar la barra lateral",
  "Chat Details": "Detalles del chat",
  "Actual Size": "Tamaño real",
  "Zoom In": "Ampliar",
  "Zoom Out": "Reducir",
  "Toggle Full Screen": "Pantalla completa",
  "About {name}": "Acerca de {name}",
  "Hide {name}": "Ocultar {name}",
  "Hide Others": "Ocultar otros",
  "Show All": "Mostrar todo",
  "Quit {name}": "Salir de {name}",
  File: "Archivo",
  Exit: "Salir",
  Quit: "Salir",
  "Page failed to load.": "No se pudo cargar la página.",
  "Renderer stopped ({reason}).": "El renderizador se detuvo ({reason}).",
  "Copy Link Address": "Copiar dirección del enlace",
  "Taskilo stopped unexpectedly.": "Taskilo se detuvo de forma inesperada.",
  Reload: "Recargar",
  "Set up Taskilo": "Configurar Taskilo",
  "Welcome to Taskilo": "Te damos la bienvenida a Taskilo",
  "Choose where Taskilo runs.": "Elige dónde se ejecuta Taskilo.",
  Instance: "Instancia",
  "Nothing to install.": "Nada que instalar.",
  "This computer": "Esta computadora",
  "Your data stays on this computer.": "Tus datos se quedan en esta computadora.",
  "Existing instance": "Instancia existente",
  "Connect to a server you or your team already run.":
    "Conéctate a un servidor que tú o tu equipo ya ejecutan.",
  "Server address": "Dirección del servidor",
  Headers: "Encabezados",
  "Check connection": "Comprobar conexión",
  "Quit Taskilo": "Salir de Taskilo",
  "Technical details": "Detalles técnicos",
  "Setup progress": "Progreso de la configuración",
  "Name: value": "Nombre: valor",
  "Replace headers": "Reemplazar encabezados",
  "Add header": "Añadir encabezado",
  "Clear headers": "Borrar encabezados",
};
