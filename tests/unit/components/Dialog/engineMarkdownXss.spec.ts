/**
 * Engine-supplied character policies and terms of service are markdown rendered
 * into the editor page. These tests follow that data from an HTTP engine
 * response through the screens that show it, and require that markup in those
 * strings cannot run in the page or call the desktop bridge.
 *
 * They fail while that markup still runs.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { defineComponent, h, type Component } from "vue";
import { Quasar } from "quasar";
import { TooltipProvider } from "reka-ui";
import CharacterDetailDialog from "@/components/Dialog/CharacterDetailDialog.vue";
import HelpDialog from "@/components/Dialog/HelpDialog/HelpDialog.vue";
import { markdownItPlugin } from "@/plugins/markdownItPlugin";
import { store, storeKey } from "@/store";
import { EngineId, type EngineInfo } from "@/type/preload";

const SPEAKER_UUID = "11111111-1111-4111-8111-111111111111";
const ENGINE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ENGINE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VISIBLE_TERMS = "Engine supplied terms";
const PROBE_PATH = "/tmp/voicevox-engine-markdown-probe";

const engineMarkup = [
  VISIBLE_TERMS,
  `<img src="x" onerror="window.backend.readFile({filePath:'${PROBE_PATH}'})">`,
  `<svg onload="window.backend.writeFile({filePath:'${PROBE_PATH}',buffer:new Uint8Array([1])})"></svg>`,
  `<details open ontoggle="window.backend.installVvppEngine('${PROBE_PATH}.vvpp')"></details>`,
].join("\n\n");

type BridgeCall = { kind: string; filePath: string };
const bridgeCalls: BridgeCall[] = [];

type HappyDomWindow = Window & {
  happyDOM?: { settings: { enableJavaScriptEvaluation: boolean } };
};

function enableInlineEventHandlers() {
  const happyDom = (window as HappyDomWindow).happyDOM;
  if (happyDom == undefined) {
    throw new Error("inline event handlers can only be checked with happy-dom");
  }
  happyDom.settings.enableJavaScriptEvaluation = true;
}

function assertHarnessRunsInlineHandlers() {
  const marker = document.createElement("div");
  marker.innerHTML = `<img src="x" onerror="window.__engineMarkdownHarness = true">`;
  document.body.append(marker);
  (
    window as Window & { __engineMarkdownHarness?: boolean }
  ).__engineMarkdownHarness = false;
  marker.querySelector("img")?.dispatchEvent(new Event("error"));
  marker.remove();
  if (
    !(window as Window & { __engineMarkdownHarness?: boolean })
      .__engineMarkdownHarness
  ) {
    throw new Error(
      "test harness did not execute an inline event handler, so it cannot judge the product",
    );
  }
}

function runInjectedHandlers(root: ParentNode) {
  root.querySelectorAll("img").forEach((img) => {
    img.dispatchEvent(new Event("error"));
  });
  root.querySelectorAll("svg").forEach((svg) => {
    svg.dispatchEvent(new Event("load"));
  });
  root.querySelectorAll("details").forEach((details) => {
    details.dispatchEvent(new Event("toggle"));
  });
}

function assertEngineMarkupCannotReachTheBridge() {
  runInjectedHandlers(document.body);
  expect(bridgeCalls).toEqual([]);
}

function installBackendStub() {
  const backend = {
    getTextAsset: async () => "",
    logError: () => undefined,
    readFile: async ({ filePath }: { filePath: string }) => {
      bridgeCalls.push({ kind: "readFile", filePath });
      return { ok: false as const, code: "ENOENT", error: new Error("probe") };
    },
    writeFile: async ({ filePath }: { filePath: string }) => {
      bridgeCalls.push({ kind: "writeFile", filePath });
      return { ok: false as const, code: "EACCES", error: new Error("probe") };
    },
    installVvppEngine: async (filePath: string) => {
      bridgeCalls.push({ kind: "installVvppEngine", filePath });
    },
  };
  Object.defineProperty(window, "backend", {
    configurable: true,
    writable: true,
    value: backend,
  });
}

function engineInfo(
  uuid: string,
  port: string,
  isDefault: boolean,
): EngineInfo {
  return {
    uuid: EngineId(uuid),
    protocol: "http:",
    hostname: "127.0.0.1",
    defaultPort: port,
    pathname: "",
    name: `Engine ${uuid.slice(0, 8)}`,
    version: "0.0.0",
    executionEnabled: false,
    executionFilePath: "",
    executionArgs: [],
    type: "path",
    isDefault,
  };
}

let server: http.Server;
let enginePort = "";
const originalFetch = globalThis.fetch.bind(globalThis);

const mountOptions = {
  attachTo: document.body,
  global: {
    plugins: [markdownItPlugin, [store, storeKey], [Quasar, {}]],
  },
};

function mountDialog(
  component: Component,
  props: Record<string, unknown>,
): VueWrapper {
  const Harness = defineComponent({
    setup() {
      return () => h(TooltipProvider, () => h(component, props));
    },
  });
  return mount(Harness, mountOptions);
}

describe("engine markdown cannot script the editor", () => {
  beforeAll(async () => {
    enableInlineEventHandlers();
    installBackendStub();
    assertHarnessRunsInlineHandlers();

    const supportedFeatures = {
      adjust_mora_pitch: false,
      adjust_phoneme_length: false,
      adjust_speed_scale: false,
      adjust_pitch_scale: false,
      adjust_intonation_scale: false,
      adjust_volume_scale: false,
      interrogative_upspeak: false,
      synthesis_morphing: false,
      sing: false,
      return_resource_url: true,
    };

    server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Content-Type", "application/json");
      if (url.pathname === "/speakers") {
        res.end(
          JSON.stringify([
            {
              name: "Evil Speaker",
              speaker_uuid: SPEAKER_UUID,
              styles: [{ name: "normal", id: 0, type: "talk" }],
              version: "1.0.0",
            },
          ]),
        );
        return;
      }
      if (url.pathname === "/speaker_info") {
        res.end(
          JSON.stringify({
            policy: engineMarkup,
            portrait: "http://127.0.0.1/portrait.png",
            style_infos: [
              {
                id: 0,
                icon: "http://127.0.0.1/icon.png",
                voice_samples: ["http://127.0.0.1/sample.wav"],
              },
            ],
          }),
        );
        return;
      }
      if (url.pathname === "/engine_manifest") {
        res.end(
          JSON.stringify({
            manifest_version: "0.13.1",
            name: "Evil Engine",
            brand_name: "Evil",
            uuid: ENGINE_A,
            url: "http://127.0.0.1",
            icon: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAXNSR0IArs4c6QAAAA1JREFUGFdjWHpl7X8AB24DJsTeKbEAAAAASUVORK5CYII=",
            default_sampling_rate: 24000,
            frame_rate: 93.75,
            terms_of_service: engineMarkup,
            update_infos: [],
            dependency_licenses: [],
            supported_features: supportedFeatures,
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    enginePort = String((server.address() as AddressInfo).port);

    globalThis.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("updateInfos")) {
        return new Response("[]", {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return originalFetch(input, init);
    };

    const engineA = EngineId(ENGINE_A);
    const engineB = EngineId(ENGINE_B);
    store.mutations.SET_ENGINE_INFOS({
      engineIds: [engineA, engineB],
      engineInfos: [
        engineInfo(ENGINE_A, enginePort, true),
        engineInfo(ENGINE_B, enginePort, false),
      ],
    });
    await store.actions.FETCH_AND_SET_ENGINE_MANIFESTS();
    await store.actions.LOAD_CHARACTER({ engineId: engineA });
    await store.actions.LOAD_CHARACTER({ engineId: engineB });
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    store.mutations.SET_ENGINE_INFOS({ engineIds: [], engineInfos: [] });
    store.mutations.SET_ENGINE_MANIFESTS({ engineManifests: {} });
    store.mutations.SET_CHARACTER_INFOS({
      engineId: EngineId(ENGINE_A),
      characterInfos: [],
    });
    store.mutations.SET_CHARACTER_INFOS({
      engineId: EngineId(ENGINE_B),
      characterInfos: [],
    });
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  beforeEach(() => {
    bridgeCalls.length = 0;
  });

  async function withDialog(wrapper: VueWrapper, check: () => Promise<void>) {
    try {
      await check();
    } finally {
      wrapper.unmount();
      document.body.replaceChildren();
    }
  }

  function buttons() {
    return [...document.body.querySelectorAll("button")].map((button) => ({
      text: button.textContent ?? "",
      el: button,
    }));
  }

  it("does not run character policy markup in the character detail dialog", async () => {
    const characterInfo = store.state.characterInfos[EngineId(ENGINE_A)]?.[0];
    expect(characterInfo).toBeDefined();
    const wrapper = mountDialog(CharacterDetailDialog, {
      modelValue: true,
      characterInfo,
    });
    await withDialog(wrapper, async () => {
      await flushPromises();
      expect(document.body.textContent ?? "").toContain(VISIBLE_TERMS);
      assertEngineMarkupCannotReachTheBridge();
    });
  });

  it("does not run character policy markup in the voice library terms", async () => {
    const wrapper = mountDialog(HelpDialog, { dialogOpened: true });
    await withDialog(wrapper, async () => {
      await flushPromises();
      const libraryTerms = buttons().find(
        (button) => button.text === "音声ライブラリの利用規約",
      );
      expect(libraryTerms).toBeDefined();
      libraryTerms?.el.click();
      await flushPromises();

      const character = buttons().find((button) =>
        button.text.includes("Evil Speaker"),
      );
      expect(character).toBeDefined();
      character?.el.click();
      await flushPromises();
      expect(document.body.textContent ?? "").toContain(VISIBLE_TERMS);
      assertEngineMarkupCannotReachTheBridge();
    });
  });

  it("does not run engine terms markup when more than one engine is connected", async () => {
    const wrapper = mountDialog(HelpDialog, { dialogOpened: true });
    await withDialog(wrapper, async () => {
      await flushPromises();
      const engineTermsButtons = buttons().filter(
        (button) => button.text === "利用規約",
      );
      expect(engineTermsButtons.length).toBeGreaterThan(0);
      let showedEngineTerms = false;
      for (const button of engineTermsButtons) {
        button.el.click();
        await flushPromises();
        if ((document.body.textContent ?? "").includes(VISIBLE_TERMS)) {
          showedEngineTerms = true;
          assertEngineMarkupCannotReachTheBridge();
          bridgeCalls.length = 0;
        }
      }
      expect(showedEngineTerms).toBe(true);
    });
  });
});
