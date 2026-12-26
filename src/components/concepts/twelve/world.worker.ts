import { generate } from './terrain';

const post = self.postMessage.bind(self) as (m: unknown, t?: Transferable[]) => void;
const w = generate((label, p) => post({ label, p }));
post({ world: w }, [w.height.buffer, w.surface.buffer, w.conifers.buffer, w.aspens.buffer, w.rocks.buffer] as Transferable[]);
