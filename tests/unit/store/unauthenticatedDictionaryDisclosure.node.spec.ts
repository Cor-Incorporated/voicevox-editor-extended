/**
 * Security spec: talk text and dictionary content must not be delivered to a
 * process that has not authenticated as the dictionary service.
 *
 * The product posts this material to 127.0.0.1:8000 while building an audio
 * query. These tests bind that port, accept the connection, and also record
 * every fetch the action makes, so a change of port or helper still fails
 * when the material is sent.
 */
/* eslint-disable vitest/expect-expect -- assertions are in assertPrivateMaterialAbsent */
import http from "node:http";
import { Window } from "happy-dom";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { extendedDictApi } from "@/infrastructures/extendedDictApi";
import type { AudioQueryForDict } from "@/infrastructures/extendedDictApi";
import { cloneWithUnwrapProxy } from "@/helpers/cloneWithUnwrapProxy";
import { getEngineManifestMock } from "@/mock/engineMock/manifestMock";
import type { State, EditorAudioQuery } from "@/store/type";
import {
  AudioKey,
  EngineId,
  SpeakerId,
  StyleId,
  type Voice,
} from "@/type/preload";

const DICTIONARY_PORT = 8000;

const engineId = EngineId("c7b58856-bd56-4aa1-afb7-b8415f824b06");
const speakerId = SpeakerId("7ffcb7ce-00ec-4bdc-82cd-45a8889e43ff");
const styleId = StyleId(0);
const voice: Voice = { engineId, speakerId, styleId };

type Capture = {
  url: string;
  body: string;
  headers: http.IncomingHttpHeaders;
};

type StoreModule = typeof import("@/store");

let storeModule: StoreModule;
let initialState: State;
let server: http.Server;
const tcpCaptures: Capture[] = [];
const fetchCaptures: Capture[] = [];
let originalFetch: typeof globalThis.fetch;

beforeAll(async () => {
  // The store logs engine failures through the preload bridge. The bridge
  // does not provide a dictionary credential.
  const backend = {
    logError() {
      return undefined;
    },
  };
  const dom = new Window({ url: "http://127.0.0.1/" });
  // platform.ts treats a happyDOM marker as the node runtime, so the
  // engine mock still loads its local dictionary.
  Object.assign(dom, { backend, happyDOM: {} });
  // Publish the DOM constructors Quasar and Vue expect, and keep Node's
  // fetch so dictionary requests hit the listener started below.
  for (
    let prototype: object | null = dom;
    prototype != null && prototype !== Object.prototype;
    prototype = Object.getPrototypeOf(prototype) as object | null
  ) {
    for (const key of Object.getOwnPropertyNames(prototype)) {
      if (key in globalThis) continue;
      const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
      if (descriptor == undefined) continue;
      try {
        Object.defineProperty(globalThis, key, descriptor);
      } catch {
        // Some host properties cannot be copied. The import below reports
        // the next missing name if one of them is required.
      }
    }
  }
  Object.assign(globalThis, {
    window: dom,
    document: dom.document,
  });

  storeModule = await import("@/store");
  initialState = cloneWithUnwrapProxy(storeModule.store.state);
});

beforeEach(async () => {
  tcpCaptures.length = 0;
  fetchCaptures.length = 0;
  server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      tcpCaptures.push({
        url: request.url ?? "",
        body: Buffer.concat(chunks).toString("utf8"),
        headers: request.headers,
      });
      // A body that is not a dictionary result. The editor currently accepts
      // the TCP connection before it looks at this payload.
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end("{}");
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(DICTIONARY_PORT, "127.0.0.1", () => resolve());
  });

  originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    fetchCaptures.push({
      url: requestUrl(input),
      body: await bodyText(init?.body),
      headers: {},
    });
    return originalFetch(input, init);
  };
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

afterAll(() => {
  Reflect.deleteProperty(globalThis, "window");
});

test("changing talk text with no audio query yet does not reveal the line to an unauthenticated listener", async () => {
  const line = "こんにちは、未保存の原稿です";
  const audioKey = installTalkLine(line, { withQuery: false });

  const returned = await runAction<undefined>("COMMAND_CHANGE_AUDIO_TEXT", {
    audioKey,
    text: line,
  });

  expect(returned).toBeUndefined();
  expect(storeModule.store.state.audioItems[audioKey].text).toBe(line);
  assertPrivateMaterialAbsent([
    line,
    ...moraTexts(storeModule.store.state.audioItems[audioKey].query),
  ]);
});

test("changing talk text when an audio query already exists does not reveal the line", async () => {
  const line = "こんばんは、非公開の文章です";
  const existingMora = "既存クエリ秘密モーラ";
  const audioKey = installTalkLine("旧テキスト", {
    withQuery: true,
    moraText: existingMora,
  });

  await runAction<undefined>("COMMAND_CHANGE_AUDIO_TEXT", {
    audioKey,
    text: line,
  });

  expect(storeModule.store.state.audioItems[audioKey].text).toBe(line);
  assertPrivateMaterialAbsent([
    line,
    existingMora,
    ...moraTexts(storeModule.store.state.audioItems[audioKey].query),
  ]);
});

test("fetching an audio query does not reveal the spoken line", async () => {
  const line = "おはよう、下書きの台詞です";
  prepareEditorState();

  const query = await runAction<EditorAudioQuery>("FETCH_AUDIO_QUERY", {
    text: line,
    engineId,
    styleId,
  });

  assertPrivateMaterialAbsent([line, ...moraTexts(query)]);
});

test("generating an audio item does not reveal the spoken line", async () => {
  const line = "ありがとう、個人的なメモです";
  prepareEditorState();

  const audioItem = await runAction<{
    text: string;
    query?: EditorAudioQuery;
  }>("GENERATE_AUDIO_ITEM", {
    text: line,
    voice,
  });

  expect(audioItem.text).toBe(line);
  assertPrivateMaterialAbsent([line, ...moraTexts(audioItem.query)]);
});

test("changing voice for a line with no query does not reveal that line", async () => {
  const line = "すみません、未保存のセリフです";
  const audioKey = installTalkLine(line, { withQuery: false });

  await runAction<undefined>("COMMAND_MULTI_CHANGE_VOICE", {
    audioKeys: [audioKey],
    voice,
  });

  assertPrivateMaterialAbsent([
    line,
    ...moraTexts(storeModule.store.state.audioItems[audioKey].query),
  ]);
});

test("applying the dictionary does not reveal the line or its audio query to an unauthenticated listener", async () => {
  const line = "辞書適用前の非公開原稿";
  const moraText = "辞書適用秘密モーラ";
  const audioQuery = dictionaryQuery(moraText);

  await extendedDictApi.applyDictionary(audioQuery, line, styleId);

  assertPrivateMaterialAbsent([line, moraText]);
});

test("dictionary debug synthesis does not reveal the entered word", async () => {
  const word = "デバッグ合成の秘密単語";
  await extendedDictApi.synthesizeDebug(word, styleId).catch(() => undefined);
  assertPrivateMaterialAbsent([word]);
});

test("dictionary preview does not reveal the audio query text", async () => {
  const moraText = "プレビュー秘密モーラ";
  await extendedDictApi
    .synthesizePreview(dictionaryQuery(moraText), styleId)
    .catch(() => undefined);
  assertPrivateMaterialAbsent([moraText]);
});

test("registering a dictionary entry does not reveal the word or pronunciation", async () => {
  const word = "登録する秘密の単語";
  const pronunciation = "トウロクスルヒミツノタンゴ";
  await extendedDictApi
    .create({
      word,
      pronunciation,
      accent_type: 0,
      mora_count: 1,
      pitch_values: [1],
      length_values: [0.1],
      speaker_id: styleId,
    })
    .catch(() => undefined);
  assertPrivateMaterialAbsent([word, pronunciation]);
});

test("deleting a dictionary entry does not reveal the word", async () => {
  const word = "削除する秘密の単語";
  await extendedDictApi.delete(word).catch(() => undefined);
  assertPrivateMaterialAbsent([word]);
});

async function runAction<T>(action: string, payload: unknown): Promise<T> {
  const dispatch = storeModule.store.dispatch as (
    name: string,
    body: unknown,
  ) => Promise<unknown>;
  const result = await dispatch(action, payload);
  return result as T;
}

function assertPrivateMaterialAbsent(materials: string[]) {
  const transcript = [...tcpCaptures, ...fetchCaptures]
    .map((capture) =>
      [
        capture.url,
        decodeRepeated(capture.url),
        capture.body,
        decodeRepeated(capture.body),
        ...Object.entries(capture.headers).map(([name, value]) => {
          const rendered = Array.isArray(value)
            ? value.join(",")
            : (value ?? "");
          return `${name}: ${rendered}\n${decodeRepeated(rendered)}`;
        }),
      ].join("\n"),
    )
    .join("\n");
  const jsonStrings = new Set<string>();
  for (const capture of [...tcpCaptures, ...fetchCaptures]) {
    collectStrings(tryParse(capture.body), jsonStrings);
    collectStrings(tryParse(decodeRepeated(capture.body)), jsonStrings);
  }

  for (const material of materials) {
    if (material.length < 2) {
      expect(
        jsonStrings.has(material),
        "unauthenticated listener received private text as a request field",
      ).toBe(false);
      continue;
    }
    expect(
      transcript,
      "unauthenticated listener received private text",
    ).not.toContain(material);
    expect(
      jsonStrings.has(material),
      "unauthenticated listener received private text as a request field",
    ).toBe(false);
  }
}

function decodeRepeated(value: string): string {
  let decoded = value;
  for (let i = 0; i < 2; i += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  return decoded;
}

function prepareEditorState(): State {
  const state = cloneWithUnwrapProxy(initialState);
  state.engineIds = [engineId];
  state.engineInfos[engineId] = {
    uuid: engineId,
    protocol: "mock:",
    hostname: "mock",
    defaultPort: "",
    pathname: "",
    name: "mock",
    version: "0",
    executionEnabled: false,
    executionFilePath: "",
    executionArgs: [],
    type: "path",
    isDefault: true,
  };
  state.engineManifests[engineId] = getEngineManifestMock();
  state.engineStates[engineId] = "READY";
  state.defaultStyleIds = [
    {
      engineId,
      speakerUuid: speakerId,
      defaultStyleId: styleId,
    },
  ];
  state.characterInfos[engineId] = [
    {
      portraitPath: "",
      metas: {
        speakerUuid: speakerId,
        speakerName: "dummy",
        styles: [
          {
            styleName: "style0",
            styleId,
            styleType: "talk",
            iconPath: "",
            portraitPath: undefined,
            engineId,
            voiceSamplePaths: [],
          },
        ],
        policy: "",
      },
    },
  ];
  state.userCharacterOrder = [speakerId];
  state.enableMemoNotation = false;
  state.enableRubyNotation = false;
  state.enablePreset = false;
  storeModule.store.replaceState(state);
  return state;
}

function installTalkLine(
  text: string,
  options: { withQuery: boolean; moraText?: string },
): AudioKey {
  const state = prepareEditorState();
  const audioKey = AudioKey("talk-line");
  state.audioKeys = [audioKey];
  state.audioItems[audioKey] = {
    text,
    voice,
    query: options.withQuery
      ? editorQuery(options.moraText ?? "ア")
      : undefined,
  };
  storeModule.store.replaceState(state);
  return audioKey;
}

function editorQuery(moraText: string): EditorAudioQuery {
  return {
    accentPhrases: [
      {
        moras: [
          {
            text: moraText,
            vowel: "a",
            vowelLength: 0.1,
            pitch: 5,
          },
        ],
        accent: 1,
      },
    ],
    speedScale: 1,
    pitchScale: 0,
    intonationScale: 1,
    volumeScale: 1,
    prePhonemeLength: 0.1,
    postPhonemeLength: 0.1,
    pauseLengthScale: 1,
    outputSamplingRate: 24000,
    outputStereo: false,
  };
}

function dictionaryQuery(moraText: string): AudioQueryForDict {
  return {
    accent_phrases: [
      {
        moras: [
          {
            text: moraText,
            vowel: "a",
            vowel_length: 0.1,
            pitch: 5,
          },
        ],
        accent: 1,
      },
    ],
    speedScale: 1,
    pitchScale: 0,
    intonationScale: 1,
    volumeScale: 1,
    prePhonemeLength: 0.1,
    postPhonemeLength: 0.1,
    outputSamplingRate: 24000,
    outputStereo: false,
  };
}

function moraTexts(
  query:
    | {
        accentPhrases?: {
          moras: { text: string }[];
          pauseMora?: { text: string };
        }[];
      }
    | undefined,
): string[] {
  if (query?.accentPhrases == undefined) return [];
  return query.accentPhrases.flatMap((phrase) => [
    ...phrase.moras.map((mora) => mora.text),
    ...(phrase.pauseMora ? [phrase.pauseMora.text] : []),
  ]);
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

async function bodyText(body: BodyInit | null | undefined): Promise<string> {
  if (body == null) return "";
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (body instanceof Blob) return body.text();
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(body);
  if (ArrayBuffer.isView(body)) {
    return new TextDecoder().decode(
      body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
    );
  }
  return "";
}

function tryParse(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function collectStrings(value: unknown, out: Set<string>) {
  if (typeof value === "string") {
    out.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
    return;
  }
  if (value != null && typeof value === "object") {
    for (const item of Object.values(value)) collectStrings(item, out);
  }
}
