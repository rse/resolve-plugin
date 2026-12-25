/*
**  resolve-plugin -- Resolve Application Plugins in Node.js
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under MIT <https://spdx.org/licenses/MIT>
*/

import fs                               from "node:fs"
import { createRequire }                from "node:module"
import path                             from "node:path"
import process                          from "node:process"
import { fileURLToPath, pathToFileURL } from "node:url"

import NpmConfig                        from "@npmcli/config"
import npmDefinitions                   from "@npmcli/config/lib/definitions/index.js"

/*  the options for resolving a plugin  */
export type ResolvePluginOptions = {
    app?:   string  /*  name of application                     (default: name  of package enclosing "self")  */
    scope?: string  /*  NPM scope of external plugins, "": none (default: scope of package enclosing "self")  */
    self?:  string  /*  "import.meta.url" of calling module     (default: main script of process)  */
    env?:   boolean /*  resolve plugin file of environment      (default: false)  */
    int?:   boolean /*  resolve internal plugin file            (default: true)   */
    ext?:   boolean /*  resolve external plugin package         (default: false)  */
}

/*  the resolved plugin information  */
export type ResolvePluginResult = {
    origin:    "env" | "int" | "ext"
    specifier: string
    url:       string
}

/*  the relevant parts of a "package.json" file  */
type PackageConfig = {
    name?:    unknown
    main?:    unknown
    exports?: unknown
}

/*  error for invalid targets in the "exports" field of a "package.json" file  */
class InvalidTargetError extends Error {}

/*  read the "package.json" file of a directory  */
const readPackage = (dir: string): PackageConfig | undefined => {
    const file = path.join(dir, "package.json")
    if (!fs.existsSync(file))
        return undefined
    try {
        const config: unknown = JSON.parse(fs.readFileSync(file, "utf8"))
        if (typeof config !== "object" || config === null)
            throw new TypeError("not a JSON object")
        return config as PackageConfig
    }
    catch (cause: unknown) {
        throw new Error(`invalid package configuration "${file}"`, { cause })
    }
}

/*  determine all directories, from the one of a base URL up to the root one  */
const determineDirs = (base: string): string[] => {
    const start = path.resolve(fileURLToPath(new URL(".", base)))
    const dirs  = [ start ]
    for (let dir = path.dirname(start); dir !== dirs.at(-1); dir = path.dirname(dir))
        dirs.push(dir)
    return dirs
}

/*  guess the URL of the calling module from the main script of the process  */
const guessSelf = (): string => {
    const fallback = path.resolve("index.js")
    const script   = process.argv[1]
    if (!script)
        return pathToFileURL(fallback).href
    try {
        /*  honor omitted extensions, directories and symbolic links, like Node.js does  */
        return pathToFileURL(createRequire(fallback).resolve(path.resolve(script))).href
    }
    catch {
        return pathToFileURL(fallback).href
    }
}

/*  guess the application name and scope from the nearest named package enclosing a module  */
const guessApp = (self: string): { app?: string, scope?: string } => {
    for (const dir of determineDirs(self)) {
        if (path.basename(dir) === "node_modules")
            break
        const name  = readPackage(dir)?.name
        const match = typeof name === "string" ? /^(?:@([^/]+)\/)?([^/]+)$/.exec(name) : null
        if (match !== null)
            return { scope: match[1], app: match[2] }
    }
    return {}
}

/*  resolve a target of the "exports" field (null: blocked, undefined: no match)  */
const resolveTarget = (dir: string, target: unknown): string | null | undefined => {
    if (typeof target === "string") {
        /*  target has to stay inside the package  */
        if (!target.startsWith("./")
            || target.slice(2).split(/[\\/]/).some((segment) =>
                /^(?:\.|%2e){1,2}$|^node_modules$/i.test(segment)))
            throw new InvalidTargetError(`invalid "exports" target "${target}" in package "${dir}"`)
        return fileURLToPath(new URL(target, pathToFileURL(`${dir}/`)))
    }
    else if (Array.isArray(target)) {
        /*  take first usable alternative  */
        let failure: InvalidTargetError | null | undefined = target.length === 0 ? null : undefined
        for (const item of target) {
            try {
                const file = resolveTarget(dir, item)
                if (typeof file === "string")
                    return file
                if (file === null)
                    failure = null
            }
            catch (error: unknown) {
                if (!(error instanceof InvalidTargetError))
                    throw error
                failure = error
            }
        }
        if (failure instanceof InvalidTargetError)
            throw failure
        return failure
    }
    else if (typeof target === "object" && target !== null) {
        /*  take first matching condition, in order of definition  */
        for (const [ condition, value ] of Object.entries(target)) {
            if ([ "node", "import", "node-addons", "module-sync", "default" ].includes(condition)) {
                const file = resolveTarget(dir, value)
                if (file !== undefined)
                    return file
            }
        }
        return undefined
    }
    else if (target === null || target === undefined)
        return target
    throw new InvalidTargetError(`invalid "exports" target in package "${dir}"`)
}

/*  resolve the main entry point of a package through its "exports" field  */
const resolveExports = (dir: string, exports: unknown): string => {
    let target = exports
    if (typeof exports === "object" && exports !== null && !Array.isArray(exports)) {
        const keys  = Object.keys(exports)
        const paths = keys.filter((key) => key.startsWith("."))
        if (paths.length > 0 && paths.length < keys.length)
            throw new Error(`"exports" mixes subpaths and conditions in package "${dir}"`)
        if (paths.length > 0)
            target = (exports as Record<string, unknown>)["."]
    }

    /*  resolve target into file  */
    const file = resolveTarget(dir, target)
    if (typeof file !== "string")
        throw new Error(`no "exports" main defined in package "${dir}"`)
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile())
        throw new Error(`"exports" main "${file}" not found in package "${dir}"`)
    return file
}

/*  resolve the main entry point of a package, like the ESM resolver of Node.js does  */
const resolvePackage = (name: string, base: string): string | undefined => {
    if (!/^(?:@[^\\/%]+\/)?[^.\\/%][^\\/%]*$/.test(name))
        throw new Error(`invalid package name "${name}"`)
    const dirs = determineDirs(base)

    /*  support self-reference of the enclosing package  */
    for (const dir of dirs) {
        if (path.basename(dir) === "node_modules")
            break
        const config = readPackage(dir)
        if (config !== undefined) {
            if (config.name === name && (config.exports ?? null) !== null)
                return resolveExports(dir, config.exports)
            break
        }
    }

    /*  find nearest installed package  */
    const dir = dirs.map((dir) => path.join(dir, "node_modules", name))
        .find((dir) => fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory())
    if (dir === undefined)
        return undefined
    const { main, exports } = readPackage(dir) ?? {}
    if ((exports ?? null) !== null)
        return resolveExports(dir, exports)

    /*  fallback to legacy main entry point  */
    const files = [ "index.js", "index.json", "index.node" ]
    if (typeof main === "string")
        files.unshift(...[ "", ".js", ".json", ".node", "/index.js", "/index.json", "/index.node" ]
            .map((suffix) => `${main}${suffix}`))
    const entry = files.map((file) => path.join(dir, file))
        .find((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile())
    if (entry === undefined)
        throw new Error(`no main entry point found in package "${dir}"`)
    return entry
}

/*  convert the path of an existing file into a URL, with symbolic links resolved  */
const fileToURL = (file: string): string =>
    pathToFileURL(fs.realpathSync(file)).href

/*  determine base URLs for resolving globally installed NPM packages  */
const determineGlobals = async (): Promise<string[]> => {
    const windows = process.platform === "win32"
    const modules = windows ? "node_modules" : "lib/node_modules"
    const config  = new NpmConfig({
        argv:        [],
        definitions: npmDefinitions.definitions,
        env:         { ...process.env },
        npmPath:     path.resolve(process.execPath, windows ? ".." : "../..", modules, "npm"),
        shorthands:  {}
    })
    await config.load()

    /*  determine package directory below the global prefix  */
    const prefix = config.globalPrefix
        || path.resolve(process.execPath, windows ? ".." : "../..")
    const bases = [ new URL(modules, `${pathToFileURL(prefix).href}/`).href ]

    /*  Electron runs its own Node, so additionally honor the system Node of NVM  */
    if (process.versions.electron !== undefined && process.env.NVM_BIN)
        bases.push(new URL(modules, pathToFileURL(process.env.NVM_BIN)).href)
    return bases
}

/*  the (cached) base URLs of globally installed NPM packages  */
let globals: Promise<string[]> | undefined

/*  resolve all variants of a plugin, in order of precedence  */
export const resolvePlugin = async (plugin: string, options: ResolvePluginOptions = {}): Promise<ResolvePluginResult[]> => {
    /*  determine options, with guessed fallback values  */
    const self    = options.self ?? guessSelf()
    const guessed = options.app === undefined || options.scope === undefined ? guessApp(self) : {}
    const app     = options.app   ?? guessed.app
    const scope   = options.scope ?? guessed.scope
    const env     = options.env   ?? false
    const int     = options.int   ?? true
    const ext     = options.ext   ?? false
    if (!app)
        throw new Error(`cannot guess application name for "${self}": use option "app"`)

    /*  determine unscoped plugin name and prepare for resolving  */
    const name = `${app}-plugin-${plugin}`
    const resolved: ResolvePluginResult[] = []

    /*  honor explicit plugin file, given by environment variable <APP>_PLUGIN_<PLUGIN>  */
    if (env) {
        const envName = name.toUpperCase().replace(/[^A-Z0-9]/g, "_")
        const envFile = process.env[envName]
        if (envFile) {
            const file = path.resolve(envFile)
            if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile())
                throw new Error(`plugin file "${file}" not found (environment variable "${envName}")`)
            resolved.push({ origin: "env", specifier: envFile, url: fileToURL(file) })
        }
    }

    /*  honor internal plugin file, located next to the calling module and with same extension  */
    if (int) {
        const selfFile = fileURLToPath(self)
        const internal = `./${name}${path.extname(selfFile)}`
        const file     = path.resolve(path.dirname(selfFile), internal)
        if (fs.statSync(file, { throwIfNoEntry: false })?.isFile())
            resolved.push({ origin: "int", specifier: internal, url: fileToURL(file) })
    }

    /*  honor external plugin package, with globally installed ones checked after local ones  */
    if (ext) {
        globals ??= determineGlobals().catch((error: unknown) => {
            globals = undefined
            throw error
        })
        const cwd  = pathToFileURL(`${process.cwd()}/`).href
        const from = [ cwd, self, ...await globals ]

        /*  prefer the scoped package over the unscoped one, independent of their locations  */
        const specifiers = scope ? [ `@${scope.replace(/^@/, "")}/${name}`, name ] : [ name ]
        const candidates = specifiers.flatMap((specifier) => from.map((base) => ({ specifier, base })))
        let external: ResolvePluginResult | undefined
        let failure:  unknown
        for (const { specifier, base } of candidates) {
            try {
                const entry = resolvePackage(specifier, base)
                if (entry !== undefined) {
                    external = { origin: "ext", specifier, url: fileToURL(entry) }
                    break
                }
            }
            catch (error: unknown) {
                failure ??= error
            }
        }

        /*  skip plugins not found, but report broken ones  */
        if (external !== undefined)
            resolved.push(external)
        else if (failure !== undefined)
            throw failure
    }
    return resolved
}

