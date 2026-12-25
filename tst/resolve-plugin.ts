/*
**  resolve-plugin -- Resolve Application Plugins in Node.js
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under MIT <https://spdx.org/licenses/MIT>
*/

import assert                                          from "node:assert/strict"
import fs                                              from "node:fs"
import os                                              from "node:os"
import path                                            from "node:path"
import process                                         from "node:process"
import { pathToFileURL }                               from "node:url"

import { describe, it, before, beforeEach, afterEach } from "mocha"

import { resolvePlugin, type ResolvePluginOptions }    from "resolve-plugin"

describe("resolvePlugin", () => {
    /*  the original process state  */
    const origCwd = process.cwd()
    const origEnv = process.env
    const origArg = process.argv[1]

    /*  the sandbox directories (constant, as the library caches the global prefix)  */
    const root    = path.join(fs.realpathSync(os.tmpdir()), `resolve-plugin-${process.pid}`)
    const cwd     = path.join(root, "cwd")
    const app     = path.join(root, "app")
    const global  = path.join(root, "global")
    const modules = path.join(global, process.platform === "win32" ? "" : "lib")
    const self    = pathToFileURL(path.join(app, "app.js")).href

    /*  create a file (with its parent directories) and return its path  */
    const write = (dir: string, file: string, content = "") => {
        const target = path.join(dir, file)
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, content)
        return target
    }

    /*  create a plugin package and return the path of its entry file  */
    const install = (dir: string, options: { name?: string, config?: object, entry?: string } = {}) => {
        const { name = "foo-plugin-bar", config = { exports: "./main.js" }, entry = "main.js" } = options
        write(dir, `node_modules/${name}/package.json`,
            JSON.stringify({ name, type: "module", ...config }))
        return write(dir, `node_modules/${name}/${entry}`, "export default \"bar\"\n")
    }

    /*  create an expected external result  */
    const external = (file: string, specifier = "foo-plugin-bar") =>
        ({ origin: "ext", specifier, url: pathToFileURL(file).href })

    /*  resolve a plugin with all origins enabled by default  */
    const resolveAll = (plugin: string, options: ResolvePluginOptions = {}) =>
        resolvePlugin(plugin, { env: true, int: true, ext: true, ...options })

    /*  set up and tear down the sandbox for each test  */
    before(() => {
        assert.ok(!fs.existsSync(root), `sandbox "${root}" already exists`)
    })
    beforeEach(() => {
        for (const dir of [ cwd, app, global ])
            fs.mkdirSync(dir, { recursive: true })
        process.chdir(cwd)
        process.env = {
            ...Object.fromEntries(Object.entries(origEnv).filter(([ key ]) => !/^npm_config_/i.test(key))),
            npm_config_prefix:       global,
            npm_config_userconfig:   path.join(root, "user.npmrc"),
            npm_config_globalconfig: path.join(root, "global.npmrc")
        }
    })
    afterEach(() => {
        process.chdir(origCwd)
        process.env = origEnv
        process.argv[1] = origArg
        fs.rmSync(root, { recursive: true, force: true })
    })

    it("returns an empty result for an unknown plugin", async () => {
        assert.deepEqual(await resolveAll("bar", { app: "foo", self }), [])
    })

    it("returns all variants in order of precedence", async () => {
        const env = write(root, "env.js")
        const int = write(app, "foo-plugin-bar.js")
        const ext = install(cwd)
        process.env.FOO_PLUGIN_BAR = env
        assert.deepEqual(await resolveAll("bar", { app: "foo", self }), [
            { origin: "env", specifier: env,                   url: pathToFileURL(env).href },
            { origin: "int", specifier: "./foo-plugin-bar.js", url: pathToFileURL(int).href },
            external(ext)
        ])
    })

    it("returns loadable URLs", async () => {
        install(cwd)
        const [ plugin ] = await resolveAll("bar", { app: "foo", self })
        const { default: bar } = await import(plugin.url) as { default: unknown }
        assert.equal(bar, "bar")
    })

    describe("options", () => {
        const name = "@acme/foo-plugin-bar"

        it("guesses all options from the main script", async () => {
            write(app, "package.json", JSON.stringify({ name: "@acme/foo" }))
            write(app, "dst/package.json", JSON.stringify({ type: "module" }))
            const main = write(app, "dst/app.js")
            const int  = write(app, "dst/foo-plugin-bar.js")
            const ext  = install(app, { name })
            fs.symlinkSync(main, path.join(root, "foo"))
            for (const script of [ main, main.replace(/\.js$/, ""), path.join(root, "foo") ]) {
                process.argv[1] = script
                assert.deepEqual(await resolveAll("bar"), [
                    { origin: "int", specifier: "./foo-plugin-bar.js", url: pathToFileURL(int).href },
                    external(ext, name)
                ])
            }
        })

        it("guesses all options from the current working directory without a main script", async () => {
            write(cwd, "package.json", JSON.stringify({ name: "foo" }))
            const file = install(cwd)
            process.argv[1] = ""
            assert.deepEqual(await resolveAll("bar"), [ external(file) ])
        })

        it("supports disabling the guessed scope", async () => {
            write(app, "package.json", JSON.stringify({ name: "@acme/foo" }))
            const file = install(cwd)
            install(cwd, { name })
            assert.deepEqual(await resolveAll("bar", { self, scope: "" }), [ external(file) ])
        })

        it("rejects an application name which cannot be guessed", async () => {
            await assert.rejects(resolveAll("bar", { self }), /cannot guess application name/)
        })

        it("resolves enabled origins only", async () => {
            process.env.FOO_PLUGIN_BAR = write(root, "env.js")
            write(app, "foo-plugin-bar.js")
            install(cwd)
            const origins = async (options: ResolvePluginOptions) =>
                (await resolvePlugin("bar", { app: "foo", self, ...options })).map((plugin) => plugin.origin)
            assert.deepEqual(await origins({}), [ "int" ])
            assert.deepEqual(await origins({ int: false }), [])
            assert.deepEqual(await origins({ int: false, env: true }), [ "env" ])
            assert.deepEqual(await origins({ int: false, ext: true }), [ "ext" ])
        })

        it("ignores failures of disabled origins", async () => {
            process.env.FOO_PLUGIN_BAR = "missing.js"
            install(cwd, { config: {} })
            assert.deepEqual(await resolvePlugin("bar", { app: "foo", self }), [])
        })
    })

    describe("env", () => {
        it("resolves a relative path against the current working directory", async () => {
            const file = write(cwd, "sub/env.js")
            process.env.FOO_PLUGIN_BAR = "sub/env.js"
            assert.deepEqual(await resolveAll("bar", { app: "foo", self }),
                [ { origin: "env", specifier: "sub/env.js", url: pathToFileURL(file).href } ])
        })

        it("replaces special characters in the variable name", async () => {
            process.env.MY_APP_PLUGIN_BAR_2 = write(root, "env.js")
            const plugins = await resolveAll("bar.2", { app: "my-app", self })
            assert.deepEqual(plugins.map((plugin) => plugin.origin), [ "env" ])
        })

        it("rejects a missing file", async () => {
            process.env.FOO_PLUGIN_BAR = "missing.js"
            await assert.rejects(resolveAll("bar", { app: "foo", self }),
                /plugin file ".*missing\.js" not found \(environment variable "FOO_PLUGIN_BAR"\)/)
        })
    })

    describe("int", () => {
        it("ignores a file with a different extension", async () => {
            write(app, "foo-plugin-bar.ts")
            assert.deepEqual(await resolveAll("bar", { app: "foo", self }), [])
        })
    })

    describe("ext", () => {
        it("searches current working directory, calling module, and global packages", async () => {
            const files = [ cwd, app, modules ].map((dir) => install(dir))
            for (const file of files) {
                assert.deepEqual(await resolveAll("bar", { app: "foo", self }), [ external(file) ])
                fs.rmSync(path.dirname(file), { recursive: true })
            }
            assert.deepEqual(await resolveAll("bar", { app: "foo", self }), [])
        })

        it("searches parent directories", async () => {
            const file = install(root)
            assert.deepEqual(await resolveAll("bar", { app: "foo", self }), [ external(file) ])
        })

        it("resolves symbolic links", async () => {
            const file = install(root)
            fs.renameSync(path.dirname(file), path.join(root, "linked"))
            fs.mkdirSync(path.join(cwd, "node_modules"))
            fs.symlinkSync(path.join(root, "linked"), path.join(cwd, "node_modules/foo-plugin-bar"), "junction")
            assert.deepEqual(await resolveAll("bar", { app: "foo", self }),
                [ external(path.join(root, "linked/main.js")) ])
        })

        it("prefers a scoped package over an unscoped one", async () => {
            const name     = "@acme/foo-plugin-bar"
            const unscoped = install(cwd)
            const scoped   = install(modules, { name })
            for (const scope of [ "acme", "@acme" ])
                assert.deepEqual(await resolveAll("bar", { app: "foo", self, scope }), [ external(scoped, name) ])
            assert.deepEqual(await resolveAll("bar", { app: "foo", self }), [ external(unscoped) ])
        })

        it("falls back to an unscoped package", async () => {
            const file = install(cwd)
            assert.deepEqual(await resolveAll("bar", { app: "foo", self, scope: "acme" }), [ external(file) ])
        })

        it("ignores a scoped package without a given scope", async () => {
            install(cwd, { name: "@acme/foo-plugin-bar" })
            assert.deepEqual(await resolveAll("bar", { app: "foo", self }), [])
        })

        /*  the supported ways of defining the main entry point  */
        const entries: [ string, object, string ][] = [
            [ "\"exports\" subpath",       { exports: { ".": "./main.js", "./x": "./x.js" } },         "main.js"  ],
            [ "\"exports\" condition",     { exports: { require: "./x.cjs", import: "./main.js" } },   "main.js"  ],
            [ "\"exports\" alternatives",  { exports: [ "invalid", "./main.js" ] },                    "main.js"  ],
            [ "\"exports\" over \"main\"", { exports: "./main.js", main: "./package.json" },           "main.js"  ],
            [ "\"main\"",                  { main: "main.js" },                                        "main.js"  ],
            [ "\"main\" without suffix",   { main: "./main" },                                         "main.js"  ],
            [ "\"index.js\" fallback",     {},                                                         "index.js" ]
        ]
        for (const [ title, config, entry ] of entries) {
            it(`supports entry point through ${title}`, async () => {
                const file = install(cwd, { config, entry })
                assert.deepEqual(await resolveAll("bar", { app: "foo", self }), [ external(file) ])
            })
        }

        /*  the detected ways of broken packages  */
        const failures: [ string, object, RegExp ][] = [
            [ "without entry point",         {},                                            /no main entry point found/     ],
            [ "without matching condition",  { exports: { require: "./main.js" } },         /no "exports" main defined/     ],
            [ "with escaping target",        { exports: "./../main.js" },                   /invalid "exports" target/      ],
            [ "with mixed \"exports\" keys", { exports: { ".": "./main.js", import: "" } }, /mixes subpaths and conditions/ ]
        ]
        for (const [ title, config, message ] of failures) {
            it(`rejects a package ${title}`, async () => {
                install(cwd, { config })
                await assert.rejects(resolveAll("bar", { app: "foo", self }), message)
            })
        }

        it("rejects a package with invalid configuration", async () => {
            write(cwd, "node_modules/foo-plugin-bar/package.json", "{")
            await assert.rejects(resolveAll("bar", { app: "foo", self }), /invalid package configuration/)
        })

        it("prefers a later working package over an earlier broken one", async () => {
            install(cwd, { config: {} })
            const file = install(app)
            assert.deepEqual(await resolveAll("bar", { app: "foo", self }), [ external(file) ])
        })
    })
})

