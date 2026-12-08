// The walkthrough's desktop shell, watched from outside it. nstep-up-desktop.sh compiles this file and
// starts it next to the shell (Mac only).
//   desktop-watch visible <pid>   exits 0 when no window of the process is on a display, 1 when one is
//   desktop-watch watch <pid>     stays until the process ends: a window of it that comes onto a display
//                                  has the process killed, and it exits 2
// The shell keeps its own windows out of sight (desktop-shell.cjs). This is what holds when nothing in the
// shell does: it depends on no code in the shell, nor on its inspector, nor on its answering at all, so a
// desktop shell that a person has open is never covered by a window of the walkthrough's.

import CoreGraphics
import Foundation

func windowsOnScreen(_ pid: pid_t) -> Int {
    // A list that cannot be read counts as windows: what is not known to be out of sight is not.
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] else { return -1 }
    return list.filter { ($0[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid }.count
}

let arguments = CommandLine.arguments
guard arguments.count == 3, let pid = pid_t(arguments[2]), pid > 0 else {
    FileHandle.standardError.write("desktop-watch: usage: desktop-watch visible|watch <pid>\n".data(using: .utf8)!)
    exit(64)
}
if arguments[1] == "visible" { exit(windowsOnScreen(pid) == 0 ? 0 : 1) }
guard arguments[1] == "watch" else {
    FileHandle.standardError.write("desktop-watch: usage: desktop-watch visible|watch <pid>\n".data(using: .utf8)!)
    exit(64)
}
while kill(pid, 0) == 0 {
    if windowsOnScreen(pid) != 0 {
        _ = kill(pid, SIGKILL)
        FileHandle.standardError.write("nstep walkthrough watch: a window of the shell came onto a display; the shell was stopped\n".data(using: .utf8)!)
        exit(2)
    }
    usleep(200_000)
}
