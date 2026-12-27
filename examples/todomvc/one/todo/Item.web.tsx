import classnames from 'classnames'
import { useState, type Dispatch } from 'react'
import { Input } from './Input'
import type { Action, Todo } from './reducer'

export function Item({ todo, dispatch }: { todo: Todo; dispatch: Dispatch<Action> }) {
  const [editing, setEditing] = useState(false)

  function commit(title: string) {
    if (!editing) return
    setEditing(false)
    dispatch(title ? { type: 'update', id: todo.id, title } : { type: 'remove', id: todo.id })
  }

  return (
    <li className={classnames({ completed: todo.completed, editing })}>
      <div className="view">
        <input
          className="toggle"
          type="checkbox"
          checked={todo.completed}
          onChange={() => dispatch({ type: 'toggle', id: todo.id })}
        />
        <label onDoubleClick={() => setEditing(true)}>{todo.title}</label>
        <button className="destroy" aria-label="Delete todo" onClick={() => dispatch({ type: 'remove', id: todo.id })} />
      </div>
      {editing && <Input editing label="Edit todo" defaultValue={todo.title} onSubmit={commit} onBlur={commit} />}
    </li>
  )
}
