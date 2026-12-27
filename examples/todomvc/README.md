# TodoMVC: React to One

The original is [TodoMVC's React example](https://github.com/tastejs/todomvc/tree/ff43b02e59dfa604386bb382034b2cd07c2bcd8a/examples/react) at commit `ff43b02`, by the TodoMVC team, MIT. It is not copied here. The port in [one](one) is ours; its texts and `todo/app.css` come from the original, and its styles from the `todomvc-app-css` and `todomvc-common` packages.

The recording is in [recording](recording), so you can check the port without building the original:

```sh
cd one && npm install && one build && one serve --port 4380   # needs the One CLI
cd .. && node ../../bin/one-anything.js check
```

To record the original yourself:

```sh
git clone https://github.com/tastejs/todomvc && cd todomvc && git checkout ff43b02
cd examples/react && npm ci && npm run build && npx http-server dist -p 4381 -c-1
```

What to know about this port:

- It has one route. The filter stays in the hash (`#/active`), as in the original, so old links keep working.
- The only accepted difference: the original's `base.js` asks for `/learn.json`, which its build does not contain.
