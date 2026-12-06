import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import z from "zod";
import { useNetworkJsonResource } from "./networkResourceHook";
import { headersOf, json, mockFetch } from "./test/fetchMock";
import { expectSampleForm, formWith, sampleForm, sentForm } from "./test/formData";

const networkError = () => new TypeError("Failed to fetch");

let consoleError: ReturnType<typeof spyOn>;

beforeEach(() => {
    // The hook logs failures; keep test output readable.
    consoleError = spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    cleanup();
    consoleError.mockRestore();
});

/** Calls reload() and returns its result once the request settles. */
async function reload(hook: { current: { fetch(): Promise<boolean> } }) {
    let ok!: boolean;
    await act(async () => { ok = await hook.current.fetch(); });
    return ok;
}

describe("useNetworkJsonResource", () => {
    describe("auto fetch", () => {
        test("fetches on mount and exposes the result", async () => {
            const { calls } = mockFetch(() => json({ id: 1 }));

            const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/item" }));

            expect(result.current.loading).toBe(true);
            await waitFor(() => expect(result.current.result).toEqual({ id: 1 }));

            expect(result.current.loading).toBe(false);
            expect(result.current.status).toBe(200);
            expect(result.current.error).toBeUndefined();
            expect(calls).toHaveLength(1);
            expect(calls[0]!.init.method).toBe("GET");
            expect(calls[0]!.url.href).toBe("http://localhost:3000/api/item");
        });

        test("sends the authorization header", async () => {
            const { calls } = mockFetch(() => json({}));

            renderHook(() => useNetworkJsonResource({ url: "/api/item", authorization: "Bearer xyz" }));

            await waitFor(() => expect(calls).toHaveLength(1));
            expect(headersOf(calls[0]!.init)["authorization"]).toBe("Bearer xyz");
        });

        test("does not fetch when autoFetch is false", async () => {
            const { calls } = mockFetch(() => json({}));

            const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/item", autoFetch: false }));
            await Bun.sleep(20);

            expect(calls).toHaveLength(0);
            expect(result.current).toMatchObject({ loading: false, result: undefined, status: undefined, error: undefined });
        });

        test("fetches when autoFetch changes from false to true", async () => {
            const { calls } = mockFetch(() => json({ id: 1 }));

            const { result, rerender } = renderHook(
                ({ autoFetch }) => useNetworkJsonResource({ url: "/api/item", autoFetch }),
                { initialProps: { autoFetch: false } }
            );
            await Bun.sleep(20);
            expect(calls).toHaveLength(0);

            rerender({ autoFetch: true });

            await waitFor(() => expect(result.current.result).toEqual({ id: 1 }));
            expect(calls).toHaveLength(1);
            expect(calls[0]!.init.method).toBe("GET");
        });

        test("sends a POST when autoFetch changes from its default to true", async () => {
            const { calls } = mockFetch(() => json({}));

            const { rerender } = renderHook(
                ({ autoFetch }: { autoFetch?: boolean }) =>
                    useNetworkJsonResource({ url: "/api/session", method: "POST", data: { a: 1 }, autoFetch }),
                { initialProps: {} }
            );
            await Bun.sleep(20);
            expect(calls).toHaveLength(0);

            rerender({ autoFetch: true });

            await waitFor(() => expect(calls).toHaveLength(1));
            expect(calls[0]!.init.method).toBe("POST");
            expect(calls[0]!.init.body).toBe('{"a":1}');
        });

        test("does not fetch when autoFetch changes from true to false", async () => {
            const { calls } = mockFetch(() => json({ id: 1 }));

            const { result, rerender } = renderHook(
                ({ autoFetch }) => useNetworkJsonResource({ url: "/api/item", autoFetch }),
                { initialProps: { autoFetch: true } }
            );
            await waitFor(() => expect(result.current.result).toEqual({ id: 1 }));

            rerender({ autoFetch: false });
            await Bun.sleep(20);

            expect(calls).toHaveLength(1);
            expect(result.current.result).toEqual({ id: 1 });
        });

        test("refetches when the url changes", async () => {
            const { calls } = mockFetch(url => json({ path: url.pathname }));

            const { result, rerender } = renderHook(
                ({ url }) => useNetworkJsonResource({ url }),
                { initialProps: { url: "/api/a" } }
            );
            await waitFor(() => expect(result.current.result).toEqual({ path: "/api/a" }));

            rerender({ url: "/api/b" });
            await waitFor(() => expect(result.current.result).toEqual({ path: "/api/b" }));
            expect(calls).toHaveLength(2);
        });

        test("re-rendering with the same props does not refetch or drop the in-flight request", async () => {
            const { calls } = mockFetch();

            const { result, rerender } = renderHook(() => useNetworkJsonResource({ url: "/api/item" }));
            await waitFor(() => expect(calls).toHaveLength(1));

            rerender();
            rerender();
            calls[0]!.respond(json({ id: 1 }));

            await waitFor(() => expect(result.current.result).toEqual({ id: 1 }));
            expect(calls).toHaveLength(1);
        });
    });

    describe("method and query", () => {
        test("GET sends the query as search params with no body", async () => {
            const { calls } = mockFetch(() => json({}));

            renderHook(() => useNetworkJsonResource({ url: "/api/items", data: { page: 2, tag: "a" } }));

            await waitFor(() => expect(calls).toHaveLength(1));
            expect(calls[0]!.init.method).toBe("GET");
            expect(calls[0]!.init.body).toBeUndefined();
            expect(calls[0]!.url.searchParams.get("page")).toBe("2");
            expect(calls[0]!.url.searchParams.get("tag")).toBe("a");
        });

        test("QUERY sends the query as a JSON body", async () => {
            const { calls } = mockFetch(() => json({}));

            renderHook(() =>
                useNetworkJsonResource({ url: "/api/items", method: "QUERY", data: { filter: { tag: "a" }, page: 2 } })
            );

            await waitFor(() => expect(calls).toHaveLength(1));
            expect(calls[0]!.init.method).toBe("QUERY");
            expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ filter: { tag: "a" }, page: 2 });
            expect(headersOf(calls[0]!.init)["content-type"]).toBe("application/json");
            expect(calls[0]!.url.href).toBe("http://localhost:3000/api/items");
        });

        test("QUERY with no query sends an empty JSON object", async () => {
            const { calls } = mockFetch(() => json({}));

            renderHook(() => useNetworkJsonResource({ url: "/api/items", method: "QUERY" }));

            await waitFor(() => expect(calls).toHaveLength(1));
            expect(calls[0]!.init.body).toBe("{}");
        });

        test("QUERY sends the authorization header and exposes the parsed result", async () => {
            const { calls } = mockFetch(() => json({ id: 1, extra: "stripped" }));

            const { result } = renderHook(() =>
                useNetworkJsonResource({
                    url: "/api/items",
                    method: "QUERY",
                    authorization: "Bearer xyz",
                    schema: z.object({ id: z.number() })
                })
            );

            await waitFor(() => expect(result.current.result).toEqual({ id: 1 }));
            expect(result.current.status).toBe(200);
            expect(headersOf(calls[0]!.init)["authorization"]).toBe("Bearer xyz");
        });

        test("reload() sends a QUERY request when autoFetch is false", async () => {
            const { calls } = mockFetch(() => json({ ok: true }));

            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/items", method: "QUERY", data: { q: "x" }, autoFetch: false })
            );
            expect(calls).toHaveLength(0);

            expect(await reload(result)).toBe(true);
            expect(calls).toHaveLength(1);
            expect(calls[0]!.init.method).toBe("QUERY");
            expect(calls[0]!.init.body).toBe('{"q":"x"}');
            expect(result.current.result).toEqual({ ok: true });
        });

        test("re-rendering with an equal query object does not refetch", async () => {
            const { calls } = mockFetch(() => json({}));

            // The query literal is a new object on every render, as it is in typical usage.
            const { rerender } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/items", method: "QUERY", data: { q: "a" } })
            );
            await waitFor(() => expect(calls).toHaveLength(1));

            rerender();
            rerender();
            await Bun.sleep(30);

            expect(calls).toHaveLength(1);
        });

        test.each([ "GET", "QUERY" ] as const)("%s: changing the query refetches with the new query", async method => {
            const { calls } = mockFetch(() => json({}));
            const sentQuery = (i: number) => method === "GET"
                ? calls[i]!.url.searchParams.get("q")
                : JSON.parse(calls[i]!.init.body as string).q;

            const { rerender } = renderHook(
                ({ q }) => useNetworkJsonResource({ url: "/api/items", method, data: { q } }),
                { initialProps: { q: "a" } }
            );
            await waitFor(() => expect(calls).toHaveLength(1));

            rerender({ q: "b" });

            await waitFor(() => expect(calls).toHaveLength(2));
            expect(sentQuery(1)).toBe("b");
        });

        test("changing the method refetches with the new method", async () => {
            const { calls } = mockFetch(() => json({}));

            const { rerender } = renderHook(
                ({ method }) => useNetworkJsonResource({ url: "/api/items", method }),
                { initialProps: { method: "GET" as "GET" | "QUERY" } }
            );
            await waitFor(() => expect(calls).toHaveLength(1));

            rerender({ method: "QUERY" });

            await waitFor(() => expect(calls).toHaveLength(2));
            expect(calls[1]!.init.method).toBe("QUERY");
        });

        test("reload() uses the latest query and method", async () => {
            const { calls } = mockFetch(() => json({}));

            const { result, rerender } = renderHook(
                ({ method, q }) => useNetworkJsonResource({ url: "/api/items", method, data: { q }, autoFetch: false }),
                { initialProps: { method: "GET" as "GET" | "QUERY", q: "a" } }
            );

            rerender({ method: "QUERY", q: "b" });
            await reload(result);

            expect(calls[0]!.init.method).toBe("QUERY");
            expect(calls[0]!.init.body).toBe('{"q":"b"}');
        });
    });

    describe("non-idempotent methods", () => {
        test.each([ "POST", "PUT", "PATCH", "DELETE" ])("%s does not send a request on mount", async method => {
            const { calls } = mockFetch(() => json({}));

            const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/vote", method, data: { up: true } }));
            await Bun.sleep(30);

            expect(calls).toHaveLength(0);
            expect(result.current.loading).toBe(false);
        });

        test("does not send a request when its data changes", async () => {
            const { calls } = mockFetch(() => json({}));

            const { rerender } = renderHook(
                ({ up }) => useNetworkJsonResource({ url: "/api/vote", method: "POST", data: { up } }),
                { initialProps: { up: true } }
            );
            rerender({ up: false });
            await Bun.sleep(30);

            expect(calls).toHaveLength(0);
        });

        test("switching from GET to POST does not send a POST", async () => {
            const { calls } = mockFetch(() => json({}));

            const { rerender } = renderHook(
                ({ method }) => useNetworkJsonResource({ url: "/api/vote", method }),
                { initialProps: { method: "GET" } }
            );
            await waitFor(() => expect(calls).toHaveLength(1));

            rerender({ method: "POST" });
            await Bun.sleep(30);

            expect(calls).toHaveLength(1);
        });

        test("sends a request on mount when autoFetch is explicitly true", async () => {
            const { calls } = mockFetch(() => json({}));

            renderHook(() => useNetworkJsonResource({ url: "/api/session", method: "POST", autoFetch: true }));

            await waitFor(() => expect(calls).toHaveLength(1));
            expect(calls[0]!.init.method).toBe("POST");
        });

        test("method names are case-insensitive", async () => {
            const { calls } = mockFetch(() => json({}));

            const post = renderHook(() => useNetworkJsonResource({ url: "/api/vote", method: "post" }));
            renderHook(() => useNetworkJsonResource({ url: "/api/items", method: "get" }));

            await waitFor(() => expect(calls).toHaveLength(1));
            expect(calls[0]!.init.method).toBe("GET");

            await reload(post.result);
            expect(calls[1]!.init.method).toBe("POST");
        });

        test("fetch() sends the data as a JSON body and exposes the result", async () => {
            const { calls } = mockFetch(() => json({ score: 11 }, 201));

            const { result } = renderHook(() =>
                useNetworkJsonResource({
                    url: "/api/vote",
                    method: "POST",
                    data: { up: true },
                    authorization: "Bearer xyz",
                    schema: z.object({ score: z.number() })
                })
            );

            expect(await reload(result)).toBe(true);
            expect(calls[0]!.init.method).toBe("POST");
            expect(calls[0]!.init.body).toBe('{"up":true}');
            expect(headersOf(calls[0]!.init)["content-type"]).toBe("application/json");
            expect(headersOf(calls[0]!.init)["authorization"]).toBe("Bearer xyz");
            expect(result.current).toMatchObject({ loading: false, status: 201, result: { score: 11 }, error: undefined });
        });

        test("loading is true while the request is in flight", async () => {
            const { calls } = mockFetch();
            const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/vote", method: "POST" }));
            expect(result.current.loading).toBe(false);

            act(() => { result.current.fetch(); });
            expect(result.current.loading).toBe(true);

            await act(async () => { calls[0]!.respond(json({ score: 1 })); });
            await waitFor(() => expect(result.current.loading).toBe(false));
        });

        test("fetch(newData) sends newData instead of the hook's data, for that call only", async () => {
            const { calls } = mockFetch(() => json({}));
            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/vote", method: "POST", data: { up: true } })
            );

            await act(async () => { await result.current.fetch({ up: false }); });
            await reload(result);

            expect(calls[0]!.init.body).toBe('{"up":false}');
            expect(calls[1]!.init.body).toBe('{"up":true}');
        });

        test("fetch(newData) with GET sends newData as search params", async () => {
            const { calls } = mockFetch(() => json({}));
            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/items", data: { page: 1 }, autoFetch: false })
            );

            await act(async () => { await result.current.fetch({ page: 2 }); });

            expect(calls[0]!.url.searchParams.get("page")).toBe("2");
        });

        test("an error response sets error and fetch() still resolves true", async () => {
            mockFetch(() => json({ message: "Already voted" }, 409));
            const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/vote", method: "POST" }));

            expect(await reload(result)).toBe(true);
            expect(result.current).toMatchObject({ loading: false, status: 409, error: { message: "Already voted" } });
        });

        describe("calling fetch() again before the first request settles", () => {
            // Being aborted by a newer call is normal behavior, not an external error, so both calls resolve true.
            test("both calls resolve true and the second call's result is kept", async () => {
                const { calls } = mockFetch();
                const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/vote", method: "POST" }));

                let first!: Promise<boolean>;
                let second!: Promise<boolean>;
                act(() => { first = result.current.fetch({ up: true }); });
                act(() => { second = result.current.fetch({ up: false }); });

                await act(async () => { calls[1]!.respond(json({ score: 9 })); });

                expect(calls[0]!.init.signal?.aborted).toBe(true);
                expect(await first).toBe(true);
                expect(await second).toBe(true);
                expect(result.current.result).toEqual({ score: 9 });
            });

            test("loading stays true until the second request settles", async () => {
                const { calls } = mockFetch();
                const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/vote", method: "POST" }));

                act(() => { result.current.fetch({ up: true }); });
                act(() => { result.current.fetch({ up: false }); });
                await act(async () => { await Bun.sleep(10); });

                expect(result.current.loading).toBe(true);

                await act(async () => { calls[1]!.respond(json({ score: 9 })); });
                await waitFor(() => expect(result.current.loading).toBe(false));
            });

            test("with cachePrevious, the aborted first call does not clear the previous result", async () => {
                const { calls } = mockFetch();
                const { result } = renderHook(() =>
                    useNetworkJsonResource({ url: "/api/vote", method: "POST", cachePrevious: true })
                );

                act(() => { result.current.fetch(); });
                await act(async () => { calls[0]!.respond(json({ score: 8 })); });
                await waitFor(() => expect(result.current.result).toEqual({ score: 8 }));

                act(() => { result.current.fetch(); });
                act(() => { result.current.fetch(); });
                await act(async () => { await Bun.sleep(10); });

                expect(result.current.result).toEqual({ score: 8 });
            });
        });
    });

    describe("FormData", () => {
        test("fetch() sends FormData from the hook's data as multipart", async () => {
            const { calls } = mockFetch(() => json({ id: 7 }, 201));
            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/upload", method: "POST", data: sampleForm(), authorization: "Bearer t" })
            );

            expect(await reload(result)).toBe(true);

            const [ call ] = calls;
            expect(call!.init.method).toBe("POST");
            expect(headersOf(call!.init)["authorization"]).toBe("Bearer t");
            expect(headersOf(call!.init)["content-type"]).toBeUndefined();

            const { contentType, form } = await sentForm(call!);
            expect(contentType).toMatch(/^multipart\/form-data; boundary=.+/);
            await expectSampleForm(form);
            expect(result.current).toMatchObject({ loading: false, status: 201, result: { id: 7 } });
        });

        test("fetch(formData) sends multipart for that call only, when the hook's data is an object", async () => {
            const { calls } = mockFetch(() => json({}));
            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/upload", method: "POST", data: { title: "plain" } })
            );

            await act(async () => { await result.current.fetch(sampleForm()); });
            await reload(result);

            await expectSampleForm((await sentForm(calls[0]!)).form);
            expect(calls[1]!.init.body).toBe('{"title":"plain"}');
            expect(headersOf(calls[1]!.init)["content-type"]).toBe("application/json");
        });

        test("fetch(object) sends JSON for that call only, when the hook's data is FormData", async () => {
            const { calls } = mockFetch(() => json({}));
            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/upload", method: "POST", data: sampleForm() })
            );

            await act(async () => { await result.current.fetch({ title: "plain" }); });
            await reload(result);

            expect(calls[0]!.init.body).toBe('{"title":"plain"}');
            await expectSampleForm((await sentForm(calls[1]!)).form);
        });

        test("QUERY with FormData fetches on mount as multipart", async () => {
            const { calls } = mockFetch(() => json({ hits: 3 }));
            // Built once, like a form holding a file from an <input>. A File built on every render would
            // refetch here: happy-dom stringifies a File's name and lastModified, and browsers don't.
            const form = sampleForm();
            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/search", method: "QUERY", data: form })
            );

            await waitFor(() => expect(result.current.result).toEqual({ hits: 3 }));
            expect(calls).toHaveLength(1);
            expect(calls[0]!.init.method).toBe("QUERY");
            await expectSampleForm((await sentForm(calls[0]!)).form);
        });

        test("re-rendering with an equal new FormData does not refetch", async () => {
            const { calls } = mockFetch(() => json({}));

            // A new FormData on every render, as with an inline `new FormData(...)`.
            const { rerender } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/search", method: "QUERY", data: formWith("q", "a") })
            );
            await waitFor(() => expect(calls).toHaveLength(1));

            rerender();
            rerender();
            await Bun.sleep(30);

            expect(calls).toHaveLength(1);
        });

        test("changing the FormData's contents refetches with the new form", async () => {
            const { calls } = mockFetch(() => json({}));

            const { rerender } = renderHook(
                ({ q }) => useNetworkJsonResource({ url: "/api/search", method: "QUERY", data: formWith("q", q) }),
                { initialProps: { q: "a" } }
            );
            await waitFor(() => expect(calls).toHaveLength(1));

            rerender({ q: "b" });

            await waitFor(() => expect(calls).toHaveLength(2));
            expect((await sentForm(calls[1]!)).form.get("q")).toBe("b");
        });

        test("fetch() sends the latest FormData after the hook's data is replaced", async () => {
            const { calls } = mockFetch(() => json({}));

            const { result, rerender } = renderHook(
                ({ title }) => useNetworkJsonResource({ url: "/api/upload", method: "POST", data: formWith("title", title) }),
                { initialProps: { title: "first" } }
            );

            rerender({ title: "second" });
            await reload(result);

            expect((await sentForm(calls[0]!)).form.get("title")).toBe("second");
        });

        test("fetch() sends the latest file after the user picks a different one", async () => {
            const { calls } = mockFetch(() => json({}));
            // Two picks of files with the same name and type. A fixed lastModified makes happy-dom
            // stringify them identically, as browsers do (a File stringifies to "{}" there).
            const pick = (contents: string) => {
                const form = new FormData();
                form.append("photo", new File([ contents ], "photo.png", { type: "image/png", lastModified: 0 }));
                return form;
            };

            const { result, rerender } = renderHook(
                ({ form }) => useNetworkJsonResource({ url: "/api/upload", method: "POST", data: form }),
                { initialProps: { form: pick("first image") } }
            );

            rerender({ form: pick("second, larger image") });
            await reload(result);

            const sent = (await sentForm(calls[0]!)).form.get("photo") as File;
            expect(await sent.text()).toBe("second, larger image");
        });

        test("fetch() sends the latest values of a repeated field", async () => {
            const { calls } = mockFetch(() => json({}));
            const tags = (...values: string[]) => {
                const form = new FormData();
                for(const value of values) form.append("tag", value);
                return form;
            };

            const { result, rerender } = renderHook(
                ({ form }) => useNetworkJsonResource({ url: "/api/tags", method: "POST", data: form }),
                { initialProps: { form: tags("beach", "sunset") } }
            );

            rerender({ form: tags("lake", "sunset") });
            await reload(result);

            expect((await sentForm(calls[0]!)).form.getAll("tag")).toEqual([ "lake", "sunset" ]);
        });
    });

    describe("schema", () => {
        const Item = z.object({ id: z.number() });

        test("parses the response with the schema", async () => {
            mockFetch(() => json({ id: 1, extra: "stripped" }));

            const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/item", schema: Item }));

            await waitFor(() => expect(result.current.result).toEqual({ id: 1 }));
        });

        test("a response that fails validation counts as a failure", async () => {
            mockFetch(() => json({ id: "not a number" }));

            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/item", schema: Item, autoFetch: false })
            );

            expect(await reload(result)).toBe(false);
            expect(result.current.result).toBeUndefined();
            expect(result.current.status).toBe(200);
        });

        test("loading is false after a response fails validation", async () => {
            mockFetch(() => json({ id: "not a number" }));

            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/item", schema: Item, autoFetch: false })
            );

            await reload(result);
            expect(result.current.loading).toBe(false);
        });
    });

    describe("error responses", () => {
        test("exposes the error body and status", async () => {
            mockFetch(() => json({ message: "Nope" }, 403));

            const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/item", autoFetch: false }));

            expect(await reload(result)).toBe(true);
            expect(result.current).toMatchObject({
                loading: false,
                result: undefined,
                status: 403,
                error: { message: "Nope" }
            });
        });
    });

    describe("network failures", () => {
        test("reload() resolves false and status stays undefined", async () => {
            mockFetch(() => { throw networkError(); });

            const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/item", autoFetch: false }));

            expect(await reload(result)).toBe(false);
            expect(result.current.status).toBeUndefined();
            expect(result.current.result).toBeUndefined();
        });

        test("loading is false after a network failure", async () => {
            mockFetch(() => { throw networkError(); });

            const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/item", autoFetch: false }));

            await reload(result);
            expect(result.current.loading).toBe(false);
        });
    });

    describe("retries", () => {
        test("retries failed requests up to maxAttempts", async () => {
            let n = 0;
            const { calls } = mockFetch(() => {
                if(++n < 3) throw networkError();
                return json({ ok: true });
            });
            const retryInterval = mock((_attempt: number) => 10);

            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/item", maxAttempts: 3, retryInterval })
            );

            await waitFor(() => expect(result.current.result).toEqual({ ok: true }));
            expect(calls).toHaveLength(3);
            expect(retryInterval.mock.calls.map(c => c[0])).toEqual([ 1, 2 ]);
        });

        test("gives up after maxAttempts", async () => {
            const { calls } = mockFetch(() => { throw networkError(); });

            renderHook(() => useNetworkJsonResource({ url: "/api/item", maxAttempts: 2, retryInterval: () => 10 }));

            await waitFor(() => expect(calls).toHaveLength(2));
            await Bun.sleep(50);
            expect(calls).toHaveLength(2);
        });

        test("does not retry by default", async () => {
            const { calls } = mockFetch(() => { throw networkError(); });

            renderHook(() => useNetworkJsonResource({ url: "/api/item" }));

            await waitFor(() => expect(calls).toHaveLength(1));
            await Bun.sleep(50);
            expect(calls).toHaveLength(1);
        });

        test("does not retry HTTP error responses", async () => {
            const { calls } = mockFetch(() => json({ message: "boom" }, 500));

            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/item", maxAttempts: 3, retryInterval: () => 10 })
            );

            await waitFor(() => expect(result.current.status).toBe(500));
            await Bun.sleep(50);
            expect(calls).toHaveLength(1);
        });

        test("a new url gets a fresh retry budget", async () => {
            let bAttempts = 0;
            const { calls } = mockFetch(url => {
                if(url.pathname === "/api/a") throw networkError();
                if(++bAttempts < 2) throw networkError();
                return json({ ok: true });
            });

            const { result, rerender } = renderHook(
                ({ url }) => useNetworkJsonResource({ url, maxAttempts: 2, retryInterval: () => 10 }),
                { initialProps: { url: "/api/a" } }
            );
            await waitFor(() => expect(calls).toHaveLength(2));
            await Bun.sleep(30);

            rerender({ url: "/api/b" });

            await waitFor(() => expect(result.current.result).toEqual({ ok: true }));
        });

        test("stops retrying after unmount", async () => {
            const { calls } = mockFetch();

            const { unmount } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/item", maxAttempts: 5, retryInterval: () => 10 })
            );
            await waitFor(() => expect(calls).toHaveLength(1));

            unmount();
            calls[0]!.fail(networkError());
            await Bun.sleep(60);

            expect(calls).toHaveLength(1);
        });
    });

    describe("cachePrevious", () => {
        test("when false, clears the previous result while reloading", async () => {
            const { calls } = mockFetch();
            const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/item", autoFetch: false }));

            act(() => { result.current.fetch(); });
            await act(async () => { calls[0]!.respond(json({ v: 1 })); });
            await waitFor(() => expect(result.current.result).toEqual({ v: 1 }));

            act(() => { result.current.fetch(); });

            expect(result.current.loading).toBe(true);
            expect(result.current.result).toBeUndefined();
            expect(result.current.status).toBeUndefined();
        });

        test("when true, keeps the previous result while reloading", async () => {
            const { calls } = mockFetch();
            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/item", autoFetch: false, cachePrevious: true })
            );

            act(() => { result.current.fetch(); });
            await act(async () => { calls[0]!.respond(json({ v: 1 })); });
            await waitFor(() => expect(result.current.result).toEqual({ v: 1 }));

            act(() => { result.current.fetch(); });

            expect(result.current.loading).toBe(true);
            expect(result.current.result).toEqual({ v: 1 });
            expect(result.current.status).toBe(200);
        });

        test("when true, clears a previous error after a successful reload", async () => {
            let fail = true;
            mockFetch(() => fail ? json({ message: "down" }, 503) : json({ v: 1 }));

            const { result } = renderHook(() =>
                useNetworkJsonResource({ url: "/api/item", autoFetch: false, cachePrevious: true })
            );

            await reload(result);
            expect(result.current.error).toEqual({ message: "down" });

            fail = false;
            await reload(result);

            expect(result.current.result).toEqual({ v: 1 });
            expect(result.current.error).toBeUndefined();
        });
    });

    describe("cancellation", () => {
        test("reload() aborts the previous in-flight request", async () => {
            const { calls } = mockFetch();
            const { result } = renderHook(() => useNetworkJsonResource({ url: "/api/item", autoFetch: false }));

            act(() => { result.current.fetch(); });
            act(() => { result.current.fetch(); });

            expect(calls).toHaveLength(2);
            expect(calls[0]!.init.signal?.aborted).toBe(true);
            expect(calls[1]!.init.signal?.aborted).toBe(false);
        });

        test("unmounting aborts the in-flight request", async () => {
            const { calls } = mockFetch();
            const { unmount } = renderHook(() => useNetworkJsonResource({ url: "/api/item" }));
            await waitFor(() => expect(calls).toHaveLength(1));

            unmount();

            expect(calls[0]!.init.signal?.aborted).toBe(true);
        });

        test("a slow response for an old url does not overwrite the new url's result", async () => {
            const { calls } = mockFetch();

            const { result, rerender } = renderHook(
                ({ url }) => useNetworkJsonResource({ url }),
                { initialProps: { url: "/api/a" } }
            );
            await waitFor(() => expect(calls).toHaveLength(1));

            rerender({ url: "/api/b" });
            await waitFor(() => expect(calls).toHaveLength(2));

            await act(async () => { calls[1]!.respond(json({ from: "b" })); });
            await waitFor(() => expect(result.current.result).toEqual({ from: "b" }));

            await act(async () => { calls[0]!.respond(json({ from: "a" })); });
            await Bun.sleep(20);

            expect(result.current.result).toEqual({ from: "b" });
        });
    });
});
