// deno-lint-ignore-file
/* eslint-disable */
// biome-ignore: needed import
import type { OneRouter } from 'one'

declare module 'one' {
  export namespace OneRouter {
    export interface __routes<T extends string = string> extends Record<string, unknown> {
      StaticRoutes:
        | `/`
        | `/about`
      DynamicRoutes: `/note/${OneRouter.SingleRoutePart<T>}`
      DynamicRouteTemplate: `/note/[id]`
      IsTyped: true
      RouteTypes: {
        "/note/[id]": RouteInfo<{ "id": string }, "/note/[id]">
      }
    }
  }
}

type RouteInfo<Params extends object, Path extends string> = {
  Params: Params
  LoaderProps: import('one').LoaderProps<Params, OneRouter.LoaderSearchParams<Path>>
}