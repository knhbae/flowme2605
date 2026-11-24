'use client';
/** 공개 Flow v4.2 on a FlowMe example (dev route /alpha/f/example/<id>): 넣기 keeps the choices and opens the app, which puts them in. */
import { keepPublicPut } from '../../../../lib/flow/task-unit/flow/public-put';
import { PublicPlanPage } from './PublicPlanPage';
import type { ComponentProps } from 'react';

export function PublicExample(props: Omit<ComponentProps<typeof PublicPlanPage>, 'onPut'>) {
  return <PublicPlanPage {...props} onPut={async (put) => { keepPublicPut(window.localStorage, put); window.location.assign('/alpha'); return 'handoff'; }} />;
}
