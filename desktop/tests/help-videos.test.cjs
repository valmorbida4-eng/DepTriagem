const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const videos = require("../../build/electron/help-videos");

const entry = (extra = {}) => ({id: "a", title: {"pt-BR": "Título"}, duration: 60, version: "0.14.2",
  release: "videos-ajuda-0.14", files: {"pt-BR": "a.mp4"}, ...extra});
const parse = (list, current = "0.15.0") => videos.parseHelpVideos(JSON.stringify({videos: list}), current);

test("o endereço do vídeo só sai das releases de ajuda do repositório", () => {
  const good = videos.videosBase + "videos-ajuda-0.14/a.mp4";
  assert.equal(videos.helpVideoUrl("videos-ajuda-0.14", "a.mp4"), good);
  assert.equal(videos.isHelpVideoUrl(good), true);
  for (const [release, file] of [["v0.14.2", "a.mp4"], ["videos-ajuda/..", "a.mp4"], ["videos-ajuda", "../a.mp4"],
    ["videos-ajuda", "a.exe"], ["videos-ajuda", ".mp4"], [undefined, "a.mp4"], ["videos-ajuda", 3]]) {
    assert.equal(videos.helpVideoUrl(release, file), undefined);
  }
  for (const url of [good + "?x=1", good + "/b.mp4", good.replace("DepTriagem", "outro"), "file:///a.mp4", undefined]) {
    assert.equal(videos.isHelpVideoUrl(url), false);
  }
});

test("ignora itens inválidos e escolhe a versão adequada à instalada", () => {
  assert.deepEqual(parse([null, 3, entry({duration: 0}), entry({version: "1"}), entry({title: {en: "x"}}), entry({release: "v1"})]), []);
  assert.throws(() => videos.parseHelpVideos("{\"videos\":3}"), /Lista de vídeos inválida/);
  const three = [entry({version: "0.16.0"}), entry({version: "0.13.0"}), entry()];
  assert.deepEqual(parse(three).map(item => [item.version, item.newer]), [["0.14.2", false]]);
  assert.deepEqual(parse(three, "0.1.0").map(item => [item.version, item.newer]), [["0.16.0", true]]);
  assert.deepEqual(parse([entry(), entry({id: "b", version: "0.15.0"})]).map(item => item.id), ["b", "a"]);
});

test("a lista publicada é aceita inteira, e a falha de rede vira mensagem", async t => {
  const text = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "help-videos.json"), "utf8");
  const ids = new Set(JSON.parse(text).videos.map(item => item.id));
  assert.equal(videos.parseHelpVideos(text, "99.0.0").length, ids.size);
  t.mock.method(globalThis, "fetch", async url => { assert.equal(url, videos.videosList); return new Response(text); });
  assert.equal((await videos.helpVideos()).length, ids.size);
  t.mock.method(globalThis, "fetch", async () => new Response("não", {status: 404}));
  await assert.rejects(videos.helpVideos(), /Não foi possível carregar a lista de vídeos/);
});
