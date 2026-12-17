# Monster Mover scenarios

The fixtures `aa-*.json` in this directory are converted from the test scenarios
of [AluminumAngel/gloom](https://github.com/AluminumAngel/gloom) ("Monster
Mover", `server/scenarios.py`): the boards, the monster's action and the
hand-checked answers, one fixture per scenario. They were produced once by
`tools/convert-aa-gloom.py` and are used here as the oracle for
`src/engine/monster-ai.ts`. The solver is our own code; none of the original
solver is included.

That project is licensed under the MIT licence, which applies to these files
(Libregloom itself is under the Unlicense):

```
MIT License

Copyright (c) 2022 Daniel Nelson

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
```

Each fixture's `ai.source` names its scenario. The board is the original 16 by 7
grid mapped onto our odd-row offset layout (`ai.outside: "open"` keeps the
original's behaviour of sight crossing the notches at the grid's edge). The
original numbers its rule sets 0 Frosthaven, 1 Gloomhaven, 2 Jaws of the Lion;
`ai.expect` keys them `fh`, `gh` and `jotl`. `index.json` lists the converted
scenarios; nothing was skipped.
