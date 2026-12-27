const icons: Record<string, string> = {
  brief: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h4"/>',
  style: '<path d="M3 7h18M3 17h18"/><circle cx="8" cy="7" r="3" fill="white"/><circle cx="16" cy="17" r="3" fill="white"/>',
  radar: '<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="5"/><path d="M12 12l6-7"/><circle cx="8" cy="15" r="1" fill="currentColor"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.6M3 12h.6M3 19h.6"/>',
  help: '<circle cx="12" cy="12" r="9.4"/><path d="M9.3 9a2.8 2.8 0 1 1 4.1 2.5c-.95.5-1.4 1-1.4 2M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9.3"/><path d="M12 10.7v5.7M12 7.2h.01"/>',
  down: '<path d="m6 9 6 6 6-6"/>', left: '<path d="m15 6-6 6 6 6"/>', right: '<path d="m9 6 6 6-6 6"/>',
  calendar: '<rect x="3.3" y="5" width="17.4" height="16" rx="2.6"/><path d="M7.6 3v4M16.4 3v4M4 10h16"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4"/>',
  expand: '<path d="M3.5 9V4H9m6 0h5.5v5m0 6v5H15m-6 0H3.5v-5"/>',
  shrink: '<path d="M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5"/>',
  search: '<circle cx="10.7" cy="10.7" r="7.3"/><path d="m16 16 5 5"/>',
  activity: '<path d="M2 12h4l4-9 4 18 4-9h4"/>',
  arrow: '<path d="M3 12h17m-6-6 6 6-6 6"/>', close: '<path d="M5.5 5.5l13 13m0-13-13 13"/>',
  cloud: '<path d="M7 18H6a4.5 4.5 0 0 1-.9-8.9A7 7 0 0 1 18.7 8 5.2 5.2 0 0 1 18 18h-1M12 12v9m-3-3 3 3 3-3"/>',
  file: '<path d="M14 2H5v20h14V7l-5-5v5h5M8 12h8m-8 4h5"/>',
  check: '<path d="m4 12 5 5 11-11"/>',
  refresh: '<path d="M20 4v6h-6M4 20v-6h6M4 10a8 8 0 0 1 15-2l1 2m0 4a8 8 0 0 1-15 2l-1-2"/>'
};

export function Icon({name}: {name: string}) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"
    dangerouslySetInnerHTML={{__html: icons[name] ?? ''}} />;
}
