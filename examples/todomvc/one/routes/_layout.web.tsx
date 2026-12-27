import 'todomvc-app-css/index.css'
import 'todomvc-common/base.css'
import '../todo/app.css'
import { Slot } from 'one'

export default function Layout() {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="description" content="A TodoMVC written in React." />
        <title>TodoMVC: React</title>
      </head>
      <body>
        <section className="todoapp">
          <Slot />
        </section>
        <footer className="info">
          <p>Double-click to edit a todo</p>
          <p>Created by the TodoMVC Team</p>
          <p>Part of <a href="http://todomvc.com">TodoMVC</a></p>
        </footer>
      </body>
    </html>
  )
}
