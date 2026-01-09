const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = process.env.PORT || 5173;
const APP_ID = 550470;
const ROOT = __dirname;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(body);
}

function sendFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
      return;
    }

    const ext = path.extname(filePath);
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    send(res, 200, data, { "Content-Type": contentType });
  });
}

function handleProxy(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);
  const count = requestUrl.searchParams.get("count") || "20";
  const maxlength = requestUrl.searchParams.get("maxlength") || "300";
  const steamUrl = `https://api.steampowered.com/ISteamNews/GetNewsForApp/v0002/?appid=${APP_ID}&count=${count}&maxlength=${maxlength}&format=json`;

  https
    .get(steamUrl, (steamRes) => {
      let body = "";
      steamRes.on("data", (chunk) => {
        body += chunk;
      });
      steamRes.on("end", () => {
        send(res, steamRes.statusCode || 200, body, {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
        });
      });
    })
    .on("error", (error) => {
      send(
        res,
        502,
        JSON.stringify({ error: "Proxy request failed", detail: error.message }),
        {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
        }
      );
    });
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/steam-news")) {
    handleProxy(req, res);
    return;
  }

  let filePath = req.url;
  if (filePath === "/" || filePath === "") {
    filePath = "/index.html";
  }

  const resolvedPath = path.join(ROOT, filePath);
  if (!resolvedPath.startsWith(ROOT)) {
    send(res, 403, "Forbidden", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  sendFile(res, resolvedPath);
});

server.listen(PORT, () => {
  console.log(`NoStale Event Watch running at http://localhost:${PORT}`);
});
