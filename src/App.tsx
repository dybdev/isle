import { DynamicIsland } from './components/DynamicIsland';
import { isTauri } from './lib/native';

export default function App() {
  return (
    <>
      {/* In a plain browser, paint a stand-in desktop so the transparent overlay is visible. */}
      {!isTauri && <div className="fixed inset-0 -z-10 bg-[radial-gradient(120%_90%_at_20%_0%,#3a4a7a_0%,#1b2140_45%,#0d0f1c_100%)]" />}
      <DynamicIsland />
    </>
  );
}
