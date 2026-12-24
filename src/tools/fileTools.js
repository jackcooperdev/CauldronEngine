const Downloader = require("nodejs-file-downloader");
const fs = require("fs");
const path = require("path");
const checksum = require("checksum");
const { decompressAsync } = require('lzma1')
const { checkInternet } = require("./checkConnection.js");
const crypto = require('crypto')
const RESOURCES_PATH = process.env.RESOURCE_SERVER || "https://resources.cauldronmc.com"

let injector = {
    create: (function () {
        let regexp = /\${([^{]+)}/g;

        return function (str, o) {
            return str.replace(regexp, function (ignore, key) {
                return (key = o[key]) == null ? "" : key;
            });
        };
    })(),
};

let online = null;

function isOnline() {
    online ??= checkInternet().then(result => {
        if (!result) online = null; // don't remember "offline"
        return result;
    });
    return online;
}
async function download(url, location, fileName) {
    return new Promise(async (resolve, reject) => {
        if (await isOnline()) {
            url = injector.create(url, { resourcePath: RESOURCES_PATH })
            let attempt = 0;
            const downloader = new Downloader({
                url: url,
                directory: location,
                cloneFiles: false,
                fileName: fileName,
                maxAttempts: 5,
                shouldStop: (e) =>
                    e.statusCode >= 400 && e.statusCode < 500 && ![408, 429].includes(e.statusCode),
                onError: () => new Promise(done => setTimeout(done, 500 * 2 ** attempt++)),
            });
            try {
                await downloader.download(); //Downloader.download() resolves with some useful properties.
                resolve(true);
            } catch (error) {
                online = null;
                resolve(false);
            }
        } else {
            reject(`Version Installation is corrupted! Please Reinstall with a stable internet connection. Issue With: ${url}`);
        }
    });
}

async function downloadCompressed(item) {
    const packedName = `${item.fileName}.lzma`;
    const packedPath = path.join(item.destination, packedName);

    try {
        if (!await download(item.compressed.origin, item.destination, packedName)) return false;

        const packed = await fs.promises.readFile(packedPath);
        const hash = crypto.createHash("sha1").update(packed).digest("hex");
        if (hash !== item.compressed.sha1) return false;

        const data = await decompressAsync(packed, {
            onProgressAsync: () => new Promise(done => setImmediate(done)),
        });
        await fs.promises.writeFile(path.join(item.destination, item.fileName), data);
        return true;
    } finally {
        await fs.promises.rm(packedPath, { force: true });
    }
}
function createUUID() {
    return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16),);
}
async function validate(file) {
    return new Promise(async (resolve) => {
        if (file.destination === "no path") {
            resolve("pass");
            return;
        }
        if (file.sha1 === "NONE" && fs.existsSync(path.join(file.destination, file.fileName))) {
            resolve("pass");
            return;
        }
        checksum.file(path.join(file.destination, file.fileName), function (err, sum) {
            if (sum === file.sha1) {
                resolve(true);
            } else {
                resolve(file);
            }
        },);
    });
}

function inRange(x, min, max) {
    return ((x - min) * (x - max) <= 0);
}

module.exports = { download, validate, createUUID, inRange, downloadCompressed };
