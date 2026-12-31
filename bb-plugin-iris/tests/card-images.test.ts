// What the full-screen viewer browses: every image a card holds, hidden ones included.
import { describe, expect, it } from "vitest";
import { collectCardImages, findImage, mergeImages, withDrawn } from "../core/card-images";
import { CardRuntime, compile } from "../core/program";

const images = (source: string) => {
  const runtime = new CardRuntime(compile(source));
  return { runtime, list: collectCardImages(runtime) };
};
const srcs = (source: string) => images(source).list.map((i) => i.src);

const PICKER = `<state pick="b" note="" />
<Variants bind="pick" label="Which one?">
  <Variant value="b" label="B · Quick two"><Stack><Image src="b-rest.png" caption="At rest" /><Image src="b-hover.png" alt="Hovered" /></Stack></Variant>
  <Variant value="a" label="A · Menu"><Row>{["a-rest.png", "a-open.png"].map((s) => <Image src={s} />)}</Row></Variant>
</Variants>
<Submit />`;

describe("a card's images", () => {
  it("finds the images of every variant, not only the one shown, with the option each belongs to", () => {
    const { list } = images(PICKER);
    expect(list.map((i) => i.src)).toEqual(["b-rest.png", "b-hover.png", "a-rest.png", "a-open.png"]);
    expect(list.map((i) => i.group)).toEqual(["B · Quick two", "B · Quick two", "A · Menu", "A · Menu"]);
    expect(list[2].choice).toEqual({ bind: "pick", value: "a", label: "A · Menu" });
    expect(list[0]).toMatchObject({ caption: "At rest", alt: "At rest" });
    expect(list[1]).toMatchObject({ caption: undefined, alt: "Hovered" });
    expect(list[3].alt).toBe("a-open.png");
  });

  it("offers no pick when the variants write no state", () => {
    const { list } = images(`<Variants><Variant label="A"><Image src="a.png" /></Variant></Variants>`);
    expect(list[0].group).toBe("A");
    expect(list[0].choice).toBeUndefined();
  });

  it("reads closed tabs, details, footers and mapped data", () => {
    expect(
      srcs(`<let shots={[{ s: "1.png" }, { s: "2.png" }]} />
<Card title="Run" footer={<Image src="footer.png" />}>
  <Tabs><Tab label="Light"><Image src="light.png" /></Tab><Tab label="Dark"><Image src="dark.png" /></Tab></Tabs>
  <Details title="More"><Grid>{shots.map((x) => <Image src={x.s} />)}</Grid></Details>
</Card>`),
    ).toEqual(["light.png", "dark.png", "1.png", "2.png", "footer.png"]);
  });

  it("reads every component that draws images", () => {
    expect(srcs(`<Gallery fit={false} images={["g1.png", { src: "g2.png", caption: "Two" }]} />`)).toEqual(["g1.png", "g2.png"]);
    expect(srcs(`<Screens shots={[{ screen: "Home", column: "iPhone", src: "h.png" }, { screen: "Home", column: "Mac", src: "m.png" }]} />`)).toEqual(["h.png", "m.png"]);
    expect(srcs(`<Compare images={["before.png", "after.png"]} />`)).toEqual(["before.png", "after.png"]);
    expect(srcs(`<CompareGrid pairs={[{ ref: "r.png", cand: "c.png" }, { ref: "only.png" }]} />`)).toEqual(["r.png", "c.png", "only.png"]);
    expect(srcs(`<DeviceFrame device="iphone" src="d.png" /><Hotspots src="h.png" spots={[]} /><Annotate src="n.png" notes={[]} />`)).toEqual(["d.png", "h.png", "n.png"]);
  });

  it("keeps the rest when a part fails, and shows one picture under one caption once", () => {
    expect(srcs(`<Image src="a.png" />{nope.map((x) => x)}<Image src={missing.path} /><Image src="b.png" /><Image src="a.png" />`)).toEqual(["a.png", "b.png"]);
  });

  it("has none for a card without images", () => {
    expect(srcs(`<Card title="Numbers"><Metric label="Users" value={3} /></Card>`)).toEqual([]);
  });
});

describe("where a clicked image sits", () => {
  it("matches the words under it, then the file alone", () => {
    const list = [
      { src: "a.png", alt: "one", caption: "One" },
      { src: "a.png", alt: "two", caption: "Two" },
    ];
    expect(findImage(list, { src: "a.png", alt: "", caption: "Two" })).toBe(1);
    expect(findImage(list, { src: "a.png", alt: "", caption: "Other" })).toBe(0);
    expect(findImage(list, { src: "b.png", alt: "" })).toBe(-1);
  });

  it("opens a file two variants share at the variant on screen", () => {
    const { runtime, list } = images(`<state pick="b" /><Variants bind="pick"><Variant value="a" label="A"><Image src="now.png" /></Variant><Variant value="b" label="B"><Image src="now.png" /></Variant></Variants>`);
    expect(findImage(list, { src: "now.png", alt: "", caption: undefined }, (c) => runtime.getState(c.bind) === c.value)).toBe(1);
  });

  it("works in the images only the page shows, after the one drawn before them", () => {
    const im = (src: string, over: object = {}) => ({ src, alt: src, ...over });
    // a and d are written in the card; the cells between them, and a first photo, are only drawn.
    const list = withDrawn([im("a"), im("d")], [im("photo"), im("a", { url: "stream:a" }), im("cell1"), im("cell2"), im("d")]);
    expect(list.map((x) => x.src)).toEqual(["photo", "a", "cell1", "cell2", "d"]);
    expect(list[1]).toMatchObject({ url: "stream:a" });
    expect(withDrawn([im("hidden"), im("a")], [im("a")]).map((x) => x.src)).toEqual(["hidden", "a"]);
  });

  it("lists a thread's files once", () => {
    expect(mergeImages([[{ src: "a" }, { src: "b" }], [{ src: "b" }, { src: "c" }]]).map((x) => x.src)).toEqual(["a", "b", "c"]);
  });
});
