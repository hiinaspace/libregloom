// Which build of the engine and table a result came from: the commit a vite build was made at ("headless"
// under node). Flight results and saved bench states carry it, so a vote can be read against the engine
// that earned it.
declare const __LIBREGLOOM_BUILD__: string | undefined;
export const ENGINE_VERSION = typeof __LIBREGLOOM_BUILD__ === 'string' ? __LIBREGLOOM_BUILD__ : 'headless';
