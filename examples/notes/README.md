# Notes: Expo Router to One

A small app written for this repository: a list, a page per note, the clipboard and storage. [expo](expo) is the original, with React Native components. [one](one) is the port, with One's routes and HTML.

```sh
cd expo && npm install && npx expo export -p web && npx expo serve --port 4379
cd one && one build && one serve --port 4378   # needs the One CLI
node ../../bin/one-anything.js record && node ../../bin/one-anything.js check   # from this folder
```

What changed in the port after its first version:

- `check` found that Enter kept the cursor in the field; React Native's `TextInput` leaves it. Fixed in the port.
- While writing the flows we saw that `/note/3`, the address of a note you just added, answered 404: the port had prerendered only notes 1 and 2. The page is now rendered per request (`+ssr`), and a flow opens that address.
