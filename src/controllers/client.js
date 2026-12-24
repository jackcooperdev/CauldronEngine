const VERIFIED_LOADERS = require('../files/verifiedLoaders.json');
const { cauldronLogger } = require('../tools/logger');
const { getOperatingSystem, grabPath } = require('../tools/compatibility');
const { createUUID } = require('../tools/fileTools');
const { getCEObject } = require('./manifest');
const { verifyInstallation } = require('./queue');
const { logInjector, buildJVMRules, buildGameRules, buildFile, buildCommand } = require('../tools/launchBuilder');
const { startLegacyLogging, EXIT_MARKER } = require('../tools/legacyLogger');
const path = require('path')
const JSZip = require('jszip');
const fs = require('fs')
const { spawn } = require("child_process");
const { postProcessing } = require('../tools/postProcessor');
async function startGame(version, loaderInfo, authInfo, overrides) {
    return new Promise(async (resolve, reject) => {
        try {
            const CE_OBJECT = await installGame(version, loaderInfo);
            let CAULDRON_PATH = grabPath();
            let sessionID = createUUID();
            if (!overrides) {
                overrides = { jvm: {}, game: {}, additG: {} };
            }
            fs.mkdirSync(path.join(CAULDRON_PATH, '.temp'), { recursive: true })

            // Setup Logger
            let rawLog = null;
            const legacyLogging = !CE_OBJECT.loggingInfo;
            if (legacyLogging) {
                const sessionDir = path.join(CAULDRON_PATH, 'sessionLogs', sessionID);
                fs.mkdirSync(sessionDir, { recursive: true });
                rawLog = path.join(sessionDir, 'raw.log');
            } else {
                await logInjector(path.join(CAULDRON_PATH, 'assets', 'log_configs', CE_OBJECT.loggingInfo.id), sessionID, true);
            }

            // Grab Spec File
            const SPEC_FILE = JSON.parse(fs.readFileSync(path.join(CAULDRON_PATH, CE_OBJECT.specPath)).toString())


            // Aquire Natives

            let nativeList = CE_OBJECT.nativeList;

            const IGNORE_LIST = ["META-INF", ".git", ".sha1"];

            for (let native of nativeList) {
                const data = fs.readFileSync(native);
                const zip = await JSZip.loadAsync(data)
                const relFiles = Object.keys(zip.files).filter(
                    file => !IGNORE_LIST.some(ignored => file.includes(ignored))
                );
                for (let relFile of relFiles) {
                    const fileBuffer = await zip.files[relFile].async('nodebuffer')
                    fs.writeFileSync(path.join(CAULDRON_PATH, '.temp', relFile), fileBuffer)
                }
            };

            // Create JVM Rules
            const validRules = await buildJVMRules(SPEC_FILE, CE_OBJECT.libList, { version }, overrides.jvm);

            // Build Game Rules

            const gameRules = await buildGameRules(SPEC_FILE, authInfo, overrides.game);

            let launchDirectory = `${CAULDRON_PATH}`;
            if (overrides["game"]) {
                if (overrides["game"]["game_directory"]) {
                    launchDirectory = `${overrides["game"]["game_directory"]}`;
                }
            }

            const { javaPath, args, env } = buildCommand(SPEC_FILE, CE_OBJECT.jreVersion, validRules, gameRules);
            if (getOperatingSystem() !== "windows") fs.chmodSync(javaPath, 0o755);

            const tempDir = path.join(CAULDRON_PATH, ".temp");

            if (getOperatingSystem() !== "windows") {
                const AFTER_GAME = `
        tmp=$1 log=$2 mark=$3
        shift 3
        "$@" >> "$log" 2>&1
        echo "$mark" >> "$log"
        rm -rf "$tmp"
    `;
                spawn("sh", ["-c", AFTER_GAME, "sh", tempDir, rawLog ?? "/dev/null", EXIT_MARKER, javaPath, ...args], {
                    cwd: launchDirectory,
                    env,
                    detached: true,
                    stdio: "ignore",
                }).unref();
            } else {
                const watcher = spawn(process.execPath, [path.join(__dirname, "../tools/gameWatcher.js")], {
                    detached: true,
                    windowsHide: true,

                    stdio: ["pipe", "ignore", "ignore"],
                    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", CAULDRON_WATCHER: "1" },
                });
                watcher.stdin.end(JSON.stringify({
                    javaPath, args, env, cwd: launchDirectory, rawLog, tempDir, exitMarker: EXIT_MARKER,
                }));
                watcher.unref();
            }
            resolve(sessionID);


        } catch (e) {
            reject(e)
        }





    })
}



async function installGame(version, loaderInfo) {
    return new Promise(async (resolve, reject) => {
        try {

            let start = new Date();
            if (!loaderInfo) {
                loaderInfo = { type: 'vanilla' };
            };


            const loaderAccepted = VERIFIED_LOADERS.includes(loaderInfo.type);
            if (!loaderAccepted) {
                cauldronLogger.error('Loader Not Supported! Defaulting to Vanilla')
                loaderInfo.type = 'vanilla'
            };

            let installObject = {
                version,
                loader: loaderInfo.type,
                lv: loaderInfo.version,
            };
            if (!installObject.lv) {
                installObject.lv = 'release'
            }


            let SESSION_ID = createUUID();

            cauldronLogger.debug(`Session ID: ${SESSION_ID}`);


            let mark = Date.now();
            const CE_OBJECT = await getCEObject(installObject);
            cauldronLogger.debug(`getCEObject took ${Date.now() - mark}ms`);

            // Check For Java Installation
            let expectedJavaLoc = path.join(grabPath(), 'jvm', CE_OBJECT.jreVersion)
            if (!fs.existsSync(expectedJavaLoc)) {
                CE_OBJECT.installQueue = [...CE_OBJECT.javaQueue, ...CE_OBJECT.installQueue];
            }

            mark = Date.now();
            await verifyInstallation(CE_OBJECT.installQueue);
            cauldronLogger.debug(`verifyInstallation took ${Date.now() - mark}ms`);


            // Perform Post Actions
            if (CE_OBJECT.post) {
                let additionalLibs = await postProcessing(CE_OBJECT);
                CE_OBJECT.libList = [...CE_OBJECT.libList, ...additionalLibs]
            }
            let end = new Date();
            let time = end - start;
            cauldronLogger.debug(`Install Took ${time}ms`)
            resolve(CE_OBJECT);

        } catch (e) {
            reject(e);
        };
    })
}




module.exports = { startGame, installGame }