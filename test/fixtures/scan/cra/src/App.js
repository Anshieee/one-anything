import React from 'react'
import PropTypes from 'prop-types'
import Big from 'big.js'
import cx from 'classnames'
import { v4 } from 'uuid'

export default function App({ items }) {
  return (
    <main className={cx("app")}>
      <p>Press ` to open the console. Don't worry, it's fine.</p>
      <p title="a ' quote">He said "hi</p>
      {items.map((x) => <span key={v4()}>{x} / 2</span>)}
    </main>
  )
}
const later = () => import('late-pkg')
App.propTypes = { items: PropTypes.array }
