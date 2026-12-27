import classnames from 'classnames'
import { useReducer } from 'react'
import { useFilter } from '../todo/filter'
import { Input } from '../todo/Input'
import { Item } from '../todo/Item'
import { todoReducer } from '../todo/reducer'

const FILTERS = [['/', 'All'], ['/active', 'Active'], ['/completed', 'Completed']] as const

export default function Todos() {
  const [todos, dispatch] = useReducer(todoReducer, [])
  const filter = useFilter()
  const visible = todos.filter((todo) => (filter === '/active' ? !todo.completed : filter === '/completed' ? todo.completed : true))
  const left = todos.filter((todo) => !todo.completed).length

  return (
    <>
      <header className="header">
        <h1>todos</h1>
        <Input label="New Todo Input" placeholder="What needs to be done?" onSubmit={(title) => dispatch({ type: 'add', title })} />
      </header>
      <main className="main" hidden={todos.length === 0}>
        <div className="toggle-all-container">
          <input
            className="toggle-all"
            type="checkbox"
            id="toggle-all"
            checked={visible.length > 0 && visible.every((todo) => todo.completed)}
            onChange={(event) => dispatch({ type: 'toggle-all', completed: event.currentTarget.checked })}
          />
          <label className="toggle-all-label" htmlFor="toggle-all">Toggle All Input</label>
        </div>
        <ul className="todo-list">
          {visible.map((todo) => <Item key={todo.id} todo={todo} dispatch={dispatch} />)}
        </ul>
      </main>
      <footer className="footer" hidden={todos.length === 0}>
        <span className="todo-count">{`${left} ${left === 1 ? 'item' : 'items'} left!`}</span>
        <ul className="filters">
          {FILTERS.map(([path, name]) => (
            <li key={path}><a className={classnames({ selected: filter === path })} href={`#${path}`}>{name}</a></li>
          ))}
        </ul>
        <button className="clear-completed" hidden={left === todos.length} onClick={() => dispatch({ type: 'remove-completed' })}>
          Clear completed
        </button>
      </footer>
    </>
  )
}
