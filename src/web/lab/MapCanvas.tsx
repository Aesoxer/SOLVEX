import { useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { WorldFile } from '../../shared/lab/maps.ts';
import { createMapView, prepare } from './mapView.ts';
import type { MapData, MapOptions, MapState, MapView } from './mapView.ts';
import worldJson from './world.json';

/** The canvas of the map with its buttons: shared by the physical and the political views. */

let cached: MapData | null = null;
export const mapData = (): MapData => (cached ??= prepare(worldJson as unknown as WorldFile));

export function MapCanvas({ state, onTap, view, label }: { state: MapState; onTap: MapOptions['onTap']; view: MutableRefObject<MapView | null>; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const tap = useRef(onTap);
  tap.current = onTap;
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const made = createMapView(el, mapData(), { onTap: (x, y, reach) => tap.current(x, y, reach), onZoom: setZoomed });
    view.current = made;
    // lets the browser tests find a place on the screen
    (el as HTMLCanvasElement & { mapView?: MapView }).mapView = made;
    return () => {
      made.destroy();
      view.current = null;
    };
  }, [view]);
  useEffect(() => view.current?.show(state), [view, state]);

  return (
    <>
      <canvas ref={canvas} className="map-canvas" tabIndex={0} role="img" aria-label={label} />
      <div className="map-zoom">
        <button type="button" aria-label="Приблизить" onClick={() => view.current?.zoomBy(2)}>+</button>
        <button type="button" aria-label="Отдалить" disabled={!zoomed} onClick={() => view.current?.zoomBy(0.5)}>−</button>
      </div>
      {zoomed && (
        <button type="button" className="map-reset" onClick={() => view.current?.focus(null)}>Весь мир</button>
      )}
    </>
  );
}
