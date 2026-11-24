'use client';
/** 공개 Flow v4.2 on a FlowMe example (dev route /alpha/f/example/<id>): 넣기 keeps the choices for the app (hand-off). */
import { keepExamplePut } from '../../../../lib/flow/task-unit/flow/public-examples';
import { PublicPlanPage } from './PublicPlanPage';
import type { ComponentProps } from 'react';

export function PublicExample(props: Omit<ComponentProps<typeof PublicPlanPage>, 'onPut'>) {
  return <PublicPlanPage {...props} onPut={async (put) => { keepExamplePut(window.localStorage, put); return 'handoff'; }} />;
}
