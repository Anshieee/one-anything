export type Todo = { id: string; title: string; completed: boolean }

export type Action =
  | { type: 'add'; title: string }
  | { type: 'update'; id: string; title: string }
  | { type: 'remove'; id: string }
  | { type: 'toggle'; id: string }
  | { type: 'toggle-all'; completed: boolean }
  | { type: 'remove-completed' }

let nextId = 0

export function todoReducer(todos: Todo[], action: Action): Todo[] {
  switch (action.type) {
    case 'add':
      return [...todos, { id: String(nextId++), title: action.title, completed: false }]
    case 'update':
      return todos.map((todo) => (todo.id === action.id ? { ...todo, title: action.title } : todo))
    case 'remove':
      return todos.filter((todo) => todo.id !== action.id)
    case 'toggle':
      return todos.map((todo) => (todo.id === action.id ? { ...todo, completed: !todo.completed } : todo))
    case 'toggle-all':
      return todos.map((todo) => ({ ...todo, completed: action.completed }))
    case 'remove-completed':
      return todos.filter((todo) => !todo.completed)
  }
}
