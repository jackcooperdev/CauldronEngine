const Promise = require("bluebird");
const { download, validate, downloadCompressed } = require("../tools/fileTools.js");
const { cauldronLogger } = require("../tools/logger.js");
const fs = require("fs");
const path = require("path");
const { getOperatingSystem, grabPath } = require("../tools/compatibility.js");
const { createProgressBar } = require("../tools/progressBar.js");

function removeItem(array, item) {
    let i = array.length;

    while (i--) {
        if (array[i] === item) {
            array.splice(i, 1);
        }
    }
}


const GROUPS = ["Client", "Libraries", "Java", "Assets", "Other"];

function getGroup(item, root) {
    const destination = item.destination || "";
    if (!destination.startsWith(root)) {
        return "Other";
    }
    switch (destination.slice(root.length).split(path.sep)[0]) {
        case "versions":
            return "Client";
        case "libraries":
            return "Libraries";
        case "jvm":
            return "Java";
        case "assets":
        case "resources":
            return "Assets";
        default:
            return "Other";
    }
}

async function checkDownloadAndCheck(item, onDownload) {
    let validateItem = await validate(item);
    if (typeof validateItem != "object") return "pass";
    onDownload?.();

    if (item.compressed) {
        try {
            await downloadCompressed(item);
        } catch (e) {
            cauldronLogger.debug(`Compressed download failed: ${item.fileName}: ${e.message ?? e}`);
        }
        validateItem = await validate(item);
    }

    // Normal download, also the fallback if the compressed one failed
    let tries = 0;
    while (typeof validateItem == "object") {
        if (++tries > 3) throw `Checksum mismatch: ${item.origin}`;
        if (!await download(item.origin, item.destination, item.fileName)) {
            throw `File Not Found: ${item.origin}`;
        }
        validateItem = await validate(item);
    }

    // Outside the loop, so unpacked files are made executable too
    if (getOperatingSystem() !== "windows" && (item.fileName.includes(".jar") || item.isExecutable)) {
        fs.chmodSync(path.join(item.destination, item.fileName), 0o755);
    }
    return "pass";
}

async function verifyInstallation(queue, isAssetDownload, label = "Downloading Files") {
    return new Promise(async (resolve, reject) => {
        queue = [...new Map(queue.map(item =>
            [path.join(item.destination, item.fileName), item]
        )).values()];
        const root = path.resolve(grabPath()) + path.sep;
        const itemGroups = queue.map(item => getGroup(item, root));
        const progress = createProgressBar(label, GROUPS.map(name => ({
            name,
            total: itemGroups.filter(group => group === name).length,
        })));
        try {
            const concurrency = 128;
            const procQueue = await Promise.map(queue, async (item, index) => {
                let downloaded = false;
                const result = await checkDownloadAndCheck(item, () => downloaded = true);
                progress.tick(itemGroups[index], downloaded);
                return result;
            }, {
                concurrency: concurrency,
            });
            progress.stop();
            removeItem(procQueue, "pass");
            resolve(procQueue);
        } catch (error) {
            progress.stop(false);
            reject(error);
        }
    });
}


module.exports = { verifyInstallation };