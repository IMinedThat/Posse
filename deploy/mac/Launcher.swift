// Start the controller, then become the desktop window. The window keeps this
// process, so macOS shows one app with one Dock icon. The controller runs in
// its own session and closes when the window does.
import Foundation
import Darwin

func fail(_ text: String) -> Never {
    fputs(text + "\n", stderr)
    exit(1)
}
guard let resources = Bundle.main.resourceURL?.path,
      let program = Bundle.main.executableURL else { fail("Posse resources unavailable.") }
// A development launcher records its checkout. A packaged app is self-contained.
let project = try? String(contentsOfFile: resources + "/project", encoding: .utf8)
let folder = project ?? resources
guard FileManager.default.changeCurrentDirectoryPath(folder) else {
    fail("Posse project unavailable.")
}
let home = FileManager.default.homeDirectoryForCurrentUser.path
// Inherit the interactive user's environment, but never let Node preload a
// module before our launcher.
unsetenv("NODE_OPTIONS")
unsetenv("NODE_PATH")
let tools = home + "/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
var command: [String]
var log: String
if project != nil {
    setenv("PATH", "/opt/homebrew/bin:/usr/local/bin:" + tools, 1)
    command = ["/usr/bin/env", "node"]
    log = folder + "/.lab/desktop-launch.log"
} else {
    // Builds from before the first download used another name.
    let support = home + "/Library/Application Support/"
    let earlier = support + "Personal AI Preview"
    let data = FileManager.default.fileExists(atPath: earlier) ? earlier : support + "Posse"
    setenv("PATH", resources + "/bin:" + tools, 1)
    setenv("PERSONAL_AI_DATA", data, 1)
    command = [resources + "/bin/node"]
    log = data + "/desktop-launch.log"
}
command.append("controller/desktop.mjs")
let window = program.deletingLastPathComponent().appendingPathComponent("personal-ai").path

func run(_ arguments: [String]) -> Never {
    var argv = arguments.map { strdup($0) } + [nil]
    execv(arguments[0], &argv)
    perror("Cannot launch Posse")
    exit(1)
}
if CommandLine.arguments.count > 1 { run(command + CommandLine.arguments.dropFirst()) }

umask(0o077)
mkdir((log as NSString).deletingLastPathComponent, 0o700)
var key: [Int32] = [0, 0], life: [Int32] = [0, 0]
guard pipe(&key) == 0, pipe(&life) == 0 else { fail("Cannot connect the Posse window.") }
var files: posix_spawn_file_actions_t?
posix_spawn_file_actions_init(&files)
// The controller reads end-of-file when the window closes for any reason, and
// passes the workspace key by pipe once it is ready.
posix_spawn_file_actions_adddup2(&files, life[0], 0)
posix_spawn_file_actions_addopen(&files, 1, log, O_WRONLY | O_CREAT | O_TRUNC, 0o600)
posix_spawn_file_actions_adddup2(&files, 1, 2)
posix_spawn_file_actions_adddup2(&files, key[1], 3)
var options: posix_spawnattr_t?
posix_spawnattr_init(&options)
// launchd ends an app's process group with the app. A separate session lets the
// controller finish closing the database.
posix_spawnattr_setflags(&options, Int16(POSIX_SPAWN_SETSID | POSIX_SPAWN_CLOEXEC_DEFAULT))
var argv = (command + ["--host"]).map { strdup($0) } + [nil]
var child: pid_t = 0
guard posix_spawn(&child, command[0], &files, &options, &argv, environ) == 0 else {
    fail("Cannot start the Posse controller.")
}
setenv("POSSE_LAUNCH_LOG", log, 1)
dup2(key[0], 0)
for file in [key[0], key[1], life[0]] { close(file) }
run([window])
