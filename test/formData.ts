import { expect } from "bun:test";
import type { RecordedCall } from "./fetchMock";

/**
 * Serializes a recorded request the way fetch would, then parses it back.
 * This checks that the body really goes out as multipart/form-data.
 */
export async function sentForm(call: RecordedCall) {
    const request = new Request(call.url, call.init);
    return {
        contentType: request.headers.get("content-type"),
        form: await request.formData()
    };
}

/** A form with a text field, a repeated field and a file. Uses File because happy-dom ignores append()'s filename. */
export function sampleForm() {
    const form = new FormData();
    form.append("title", "Holiday photos");
    form.append("tag", "beach");
    form.append("tag", "sunset");
    form.append("photo", new File([ "fake image bytes" ], "photo.png", { type: "image/png" }));
    return form;
}

export async function expectSampleForm(form: FormData) {
    expect(form.get("title")).toBe("Holiday photos");
    expect(form.getAll("tag")).toEqual([ "beach", "sunset" ]);

    const photo = form.get("photo") as File;
    expect(photo.name).toBe("photo.png");
    expect(photo.type).toBe("image/png");
    expect(await photo.text()).toBe("fake image bytes");
}

/** A form with a single text field. */
export function formWith(name: string, value: string) {
    const form = new FormData();
    form.append(name, value);
    return form;
}
