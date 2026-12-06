import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import z, { ZodAny, ZodType } from "zod";
import { NetworkResource } from "./networkResource";

export interface NetworkJsonResourceOptions<Schema> {
    /**
     * Properly-structured URL string to fetch from
     */
    url: string | URL,
    
    /**
     * A function to calculate how long until the next request
     * should be attempted, in case a fetch fails.
     * 
     * Defaults to 5000ms.
     * @param attempt 
     * @returns 
     */
    retryInterval?: (attempt: number) => number,

    /**
     * How many times the request should be attempted, in
     * case a request should be re-attempted when it fails.
     * 
     * Defaults to 1.
     */
    maxAttempts?: number,

    /**
     * Zod schema determining the desired response structure.
     * 
     * Defaults to ZodAny.
     */
    schema?: Schema,

    /**
     * Whether or not to cache the previous value. Useful if
     * you don't want a flash of content when refreshing.
     * 
     * Defaults to false.
     */
    cachePrevious?: boolean,

    /**
     * Whether or not to automatically send the request when
     * the hook is called and whenever requirements change.
     * 
     * Defaults to true if the request method is
     * [idempotent](https://developer.mozilla.org/en-US/docs/Glossary/Idempotent)
     * (`GET`, `QUERY`).
     */
    autoFetch?: boolean,

    /**
     * Authorization header string to send to the server.
     * If this isn't specified, no header is set.
     */
    authorization?: string,

    /**
     * HTTP request type.
     * See https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Methods
     * 
     * Defaults to GET.
     */
    method?: string,

    /**
     * Optional data to send along with the request.
     * If using the GET method, this will be sent as URL parameters.
     * If using other methods, this will be sent as a JSON body.
     */
    data?: Record<string, any> | FormData
}

export interface NetworkJsonResourceHook<Schema extends ZodType> {
    /**
     * True when the hook is making a network request, regardless of if
     * cachePrevious is set.
     */
    loading: boolean,
    
    /**
     * Last result from the network request, in the specified Zod schema
     */
    result: z.infer<Schema> | undefined,

    /**
     * NetworkResource error returned from the request
     */
    error: NetworkResource.ErrorType | undefined,

    /**
     * HTTP status code of the response.
     * 
     * See https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status
     */
    status: number | undefined,

    /**
     * Re-sends the request to update the value stored in the hook.
     * If the body/query of the request is dependent on a temporary value,
     * a newData object can be passed. The fetch call will use this instead
     * of the value passed in the hook.
     * 
     * Returns true if an external error has not occured. True means this
     * method followed normal logic.
     */
    fetch(newData?: Record<string, any>): Promise<boolean>
}

// we don't want to automatically send requests like POST, since they
// can produce side effects on the server
const idempotentMethods = new Set([ "GET", "QUERY" ]);

// the reference of resource data will change every time its called if written
// inline, so we have to return a comparable object (string) derived from it,
// to be used as a dependency in 
function useStableResourceData(data?: object | FormData) {
    let flatData: any = null;
    if(data != null) {
        if(data instanceof FormData) {
            flatData = {};
            for(const key of data.keys()) {
                const value = data.get(key);
                
                if(value instanceof File) {
                    flatData[key] = { size: value.size, lastModified: value.lastModified };
                } else {
                    flatData[key] = value;
                }
            }
        } else {
            flatData = data;
        }
    }

    return useMemo(() => data ?? {}, [ JSON.stringify(flatData) ])
}

/**
 * Automatically fetches remote content using NetworkResource.fetch()
 */
export function useNetworkJsonResource<Schema extends ZodType = ZodAny>({
    url,
    retryInterval,
    maxAttempts,
    schema,
    autoFetch,
    cachePrevious,
    authorization,
    method,
    data
}: NetworkJsonResourceOptions<Schema>): NetworkJsonResourceHook<Schema> {
    retryInterval ??= () => 5000;
    maxAttempts ??= 1;
    cachePrevious ??= false;
    method = (method ?? "GET").toUpperCase();
    const isIdempotent = idempotentMethods.has(method);
    autoFetch ??= isIdempotent;
    
    if(data instanceof FormData) console.log(Object.fromEntries(data.entries()));
    const stableData = useStableResourceData(data);
    const [ loading, setLoading ] = useState<boolean>(false);
    const [ status, setStatus ] = useState<number | undefined>();
    const [ result, setResult ] = useState<z.infer<Schema> | undefined>();
    const [ error, setError ] = useState<NetworkResource.ErrorType | undefined>();
    
    const attempts = useRef(0);
    useEffect(() => { attempts.current = 0 }, [ url ]);

    const abortControllers = useRef<Set<AbortController>>(new Set);
    useEffect(() => () => {
        for(const abortController of abortControllers.current) {
            abortController.abort();
        }
        abortControllers.current.clear();
    }, [ cachePrevious, url, schema, authorization ]);

    const reFetch = useCallback(async (newData?: Record<string, any> | FormData) => {
        if(abortControllers.current.size > 0) {
            if(!isIdempotent) {
                console.warn("Non-idempotent requests cannot be fully aborted. Consider adding a blocker to prevent fetching of these requests while the hook is in a loading state.");
            }

            for(const abortController of abortControllers.current) {
                abortController.abort();
            }
            abortControllers.current.clear();
        }

        setLoading(true);

        if(!cachePrevious) {
            setResult(undefined);
            setError(undefined);
            setStatus(undefined);
        }

        let successfulFetch = false;

        try {
            const abortController = new AbortController;

            newData ??= stableData;
            
            abortControllers.current.add(abortController);
            const formattedURL = url instanceof URL ? url : new URL(url, document.location.origin);
            const response = await NetworkResource.fetch(formattedURL, {
                method: method,
                encodingMethod: method === "GET"
                    ? NetworkResource.BodyEncodingMethod.SEARCH
                    : (newData instanceof FormData
                        ? NetworkResource.BodyEncodingMethod.MULTIPART
                        : NetworkResource.BodyEncodingMethod.JSON
                    ),
                authorization,
                data: newData,
                signal: abortController.signal
            })
            abortControllers.current.delete(abortController);

            successfulFetch = true;
            setStatus(response.status);
            
            if(response.error) {
                setError(response.error);
            } else {
                if(cachePrevious) setError(undefined);

                if(schema) {
                    setResult(schema.parse(response.content));
                } else {
                    setResult(response.content as z.infer<Schema>);
                }
            }
            setLoading(false);
        } catch(e: any) {
            if(!(e instanceof DOMException)) {
                console.error(e);
                
                setLoading(false);
                setResult(undefined);
                setError(undefined);

                return false;
            }
        } finally {
            if(!successfulFetch) setStatus(undefined);
        }

        return true;
    }, [ cachePrevious, url, schema, authorization, method, stableData ]);

    useEffect(() => {
        if(!autoFetch) return;

        let timeoutId: number | null = null;
        let unmounted = false;

        async function tryFetch() {
            attempts.current++;
            const success = await reFetch();

            if(success) return;

            if(attempts.current >= maxAttempts!) {
                console.error("Failed to fetch " + url + " after " + attempts.current + " attempt(s)");
                return;
            }

            const nextTimeout = retryInterval!(attempts.current);

            console.error("Failed to fetch " + url + ", retrying in " + nextTimeout + "ms");

            if(unmounted) return;
            timeoutId = setTimeout(tryFetch, nextTimeout) as any;
        }

        tryFetch();

        return () => {
            if(timeoutId != null) clearInterval(timeoutId);
            unmounted = true;
        }
    }, [ cachePrevious, autoFetch, url, schema, authorization, method, stableData ]);

    return { result, status, loading, fetch: reFetch, error };
}