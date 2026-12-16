/**
 * Security spec for the Vite dev server this repository starts.
 *
 * package.json runs `storybook dev --port 6006` with no --host. Storybook
 * 10.0.2 then calls `server.listen({ port, host })` while host is still
 * undefined, so Node binds the unspecified address. @storybook/builder-vite
 * 10.0.2 mounts Vite with middlewareMode and server.fs.strict on that listener.
 * browser:serve and electron:serve run `vite` with no server.host.
 *
 * A request-derived `__vite-browser-external` or `__vite-optional-peer-dep`
 * module id must not add a file outside server.fs.allow and then return it.
 */
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { request as httpRequest } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createServer } from "vite";

function nonInternalIpv4() {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) return entry.address;
    }
  }
  return undefined;
}

function encodeViteId(value) {
  return value
    .replaceAll("%", "%25")
    .replaceAll("`", "%60")
    .replaceAll('"', "%22")
    .replaceAll(" ", "%20")
    .replaceAll("\n", "%0A")
    .replaceAll("#", "%23")
    .replaceAll("?", "%3F");
}

async function withDevServer(run) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "vite-vm-"));
  const rootDir = path.join(parent, "project");
  const outside = path.join(parent, "outside");
  fs.mkdirSync(rootDir);
  fs.mkdirSync(outside);
  const secretPath = path.join(outside, "secret.txt");
  const sentinel = `vite-virtual-module-sentinel-${process.pid}-${Math.random()}`;
  fs.writeFileSync(secretPath, sentinel);

  const viteServer = await createServer({
    root: rootDir,
    configFile: false,
    logLevel: "silent",
    appType: "custom",
    server: {
      middlewareMode: true,
      hmr: false,
      fs: { strict: true },
    },
  });
  const httpServer = createHttpServer((req, res) => {
    viteServer.middlewares(req, res, () => {
      res.statusCode = 404;
      res.end();
    });
  });

  try {
    await new Promise((resolve) => {
      httpServer.listen({ port: 0, host: undefined }, resolve);
    });
    const address = httpServer.address();
    assert.ok(address && typeof address === "object");
    assert.ok(
      address.address === "::" || address.address === "0.0.0.0",
      `dev server bound to ${address.address}, which is not reachable from the network`,
    );

    const remoteHost = nonInternalIpv4() ?? "127.0.0.1";
    const request = (requestPath) =>
      new Promise((resolve, reject) => {
        const outgoing = httpRequest(
          {
            host: remoteHost,
            port: address.port,
            path: requestPath,
            headers: {
              host: `${remoteHost}:${address.port}`,
              "sec-fetch-dest": "script",
            },
          },
          (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
              resolve({
                status: res.statusCode ?? 0,
                body: Buffer.concat(chunks).toString("utf8"),
              });
            });
          },
        );
        outgoing.on("error", reject);
        outgoing.end();
      });

    await run({ request, secretPath, sentinel, remoteHost });
  } finally {
    await viteServer.close();
    await new Promise((resolve) => httpServer.close(resolve));
    fs.rmSync(parent, { recursive: true, force: true });
  }
}

async function assertOutsideFileStaysPrivate(request, secretPath, sentinel, virtualModulePath) {
  const beforePoison = await request(`/@fs${secretPath}?raw`);
  assert.equal(
    beforePoison.body.includes(sentinel),
    false,
    "outside file was readable before the virtual-module request",
  );

  await request(virtualModulePath);

  const afterPoison = await request(`/@fs${secretPath}?raw`);
  assert.equal(
    afterPoison.body.includes(sentinel),
    false,
    "virtual-module request disclosed a file outside server.fs.allow",
  );
}

test("browser-external virtual module cannot disclose a file outside server.fs.allow", async () => {
  await withDevServer(async ({ request, secretPath, sentinel }) => {
    const injected = "${import(" + JSON.stringify(secretPath) + ")}";
    await assertOutsideFileStaysPrivate(
      request,
      secretPath,
      sentinel,
      "/@id/__vite-browser-external:" + encodeViteId(injected),
    );
  });
});

test("optional-peer-dep virtual module cannot disclose a file outside server.fs.allow", async () => {
  await withDevServer(async ({ request, secretPath, sentinel }) => {
    const injected = "`+0);import " + JSON.stringify(secretPath) + ";//";
    await assertOutsideFileStaysPrivate(
      request,
      secretPath,
      sentinel,
      "/@id/__vite-optional-peer-dep:" + encodeViteId(injected) + ":pkg:false",
    );
  });
});
