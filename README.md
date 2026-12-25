
resolve-plugin
==============

**Resolve Application Plugins in Node.js**

[![NPM](https://nodei.co/npm/resolve-plugin.svg?downloads=true&stars=true)](https://nodei.co/npm/resolve-plugin/)

[![github (project stars)](https://img.shields.io/github/stars/rse/resolve-plugin?logo=github&label=project%20stars&color=%233377aa)](https://github.com/rse/resolve-plugin)
[![github (project license)](https://img.shields.io/github/license/rse/resolve-plugin?logo=github&label=project%20license&color=%233377aa)](https://github.com/rse/resolve-plugin)
[![github (author stars)](https://img.shields.io/github/stars/rse?logo=github&label=author%20stars&color=%233377aa)](https://github.com/rse)
[![github (author followers)](https://img.shields.io/github/followers/rse?label=author%20followers&logo=github&color=%234477aa)](https://github.com/rse)

Abstract
--------

This is a small ESM-only Node.js library with a single function `resolvePlugin()`, which locates a
dynamically loadable plugin of an application through either an environment variable, local path or
dedicated NPM package. It only resolves the plugin to specifiers and URLs and never loads the plugin
itself.

Installation
------------

```sh
$ npm install resolve-plugin
```

Usage
-----

```ts
import { resolvePlugin } from "resolve-plugin"

const [ plugin ] = await resolvePlugin("bar", { app: "foo", self: import.meta.url })
if (plugin === undefined)
    throw new Error("plugin \"bar\" not found")
const { default: bar } = await import(plugin.url)
```

API
---

```ts
type ResolvePluginOptions = {
    app?:      string
    scope?:    string
    self?:     string
    env?:      boolean
    int?:      boolean
    ext?:      boolean
}
type ResolvePluginResult = {
    origin:    "env" | "int" | "ext"
    specifier: string
    url:       string
}
const resolvePlugin: (
    plugin: string,
    options?: ResolvePluginOptions
) => Promise<ResolvePluginResult[]>
```

- `plugin`: mandatory name of the plugin to resolve.

- `options.app`: name of the application. By default, it is guessed from the `name` field (without
  its scope) of the nearest named `package.json` enclosing `self`. It is used for
  the prefixes of external NPM plugin packages.

- `options.scope`: NPM scope of external plugin packages, with or without the leading `@`. By default,
  it is guessed from the scope in the same `name` field. Use an empty string for no scope at all.

- `options.self`: the `import.meta.url` of the calling application module. By default, it is guessed
  from the main script of the process or, without one, from the current working directory.

- `options.env`: whether to resolve plugins of origin `env` (see below). By default, it is `false`.

- `options.int`: whether to resolve plugins of origin `int` (see below). By default, it is `true`.

- `options.ext`: whether to resolve plugins of origin `ext` (see below). By default, it is `false`.

> **Notice:** The guessed `self` is wrong if the calling module is not located next to the main script,
> or if the application is embedded into another one, run by a test runner, or a packaged *Electron*
> application. Pass `import.meta.url` in these cases.

The result contains all found variants of the plugin `<app>-plugin-<plugin>`, in order of
precedence. It is empty if the plugin was not found at all. Each result entry
has one of the following origins, of which only the enabled ones are resolved:

1. `env`: the file given by the environment variable `<APP>_PLUGIN_<PLUGIN>`, where the
   name is in upper case and all characters other than `A-Z` and `0-9` are replaced with `_`.
   A relative path is resolved against the current working directory.

2. `int`: the file `<app>-plugin-<plugin>.<extension>`, located in the same directory as the calling
   module and having the same filename extension.

3. `ext`: the main entry point of the NPM package `<app>-plugin-<plugin>`. The package is
   searched from the current working directory, then from the calling module, and finally
   in the globally installed NPM packages. Only the first one found is returned.

   If `scope` is given or guessed, the NPM package `@<scope>/<app>-plugin-<plugin>` is searched first in all
   these locations, and `<app>-plugin-<plugin>` is just the fallback. The field `specifier` in the result 
   entries tells which one was found.

The function throws an error if the application name cannot be guessed, if the file of the
environment variable does not exist, or if an external package was found only in broken form,
e.g. without a main entry point.

> **Notice:** With `ext` enabled, plugins are also searched from the current working directory, so an
> application which loads the resolved plugins executes code from there. Run it in trusted
> directories only.

License
-------

Copyright &copy; 2026 [Dr. Ralf S. Engelschall](https://engelschall.com)<br/>
Licensed under [MIT](https://spdx.org/licenses/MIT)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

