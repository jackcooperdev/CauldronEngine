const fs = require("fs");
const { spawn } = require("child_process");

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => input += chunk);
process.stdin.on("end", () => {
    const { javaPath, args, env, cwd, rawLog, tempDir, exitMarker } = JSON.parse(input);
    const log = rawLog ? fs.openSync(rawLog, "a") : "ignore";
    const game = spawn(javaPath, args, { cwd, env, stdio: ["ignore", log, log] });
    game.on("error", e => rawLog && fs.appendFileSync(rawLog, `Could not start Java: ${e.message}\n`));
    game.on("close", () => {
        if (rawLog) fs.appendFileSync(rawLog, `${exitMarker}\n`);
        fs.rmSync(tempDir, { recursive: true, force: true });
    });
});