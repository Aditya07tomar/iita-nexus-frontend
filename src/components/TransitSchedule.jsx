import { useEffect, useState } from 'react';
import api from '../services/api';

export default function TransitSchedule() {
    const [buses, setBuses] = useState(null);
    const [error, setError] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        api.get('/bus/schedule', { signal: controller.signal })
            .then(({ data }) => setBuses(data))
            .catch(() => {
                if (!controller.signal.aborted) setError(true);
            });
        return () => controller.abort();
    }, []);

    return (
        <section className="bg-[#1a1919] border border-[rgba(73,72,71,0.15)] rounded-2xl p-6">
            <h3 className="text-xl font-bold text-white mb-6">Campus Bus Schedule</h3>
            {error && <p role="alert">The bus schedule is unavailable.</p>}
            {!error && !buses && <p>Loading schedule…</p>}
            {buses?.length === 0 && <p>No departures are scheduled.</p>}
            <ul className="space-y-3">
                {buses?.map((bus) => (
                    <li key={bus.id} className="flex justify-between gap-3 items-center p-4 rounded-xl bg-[#262626]">
                        <div>
                            <p className="font-bold text-white">{bus.route_name}</p>
                            {bus.bus_number && <p className="text-sm">{bus.bus_number}</p>}
                        </div>
                        <p className="font-mono text-[#fd9d27] shrink-0">
                            {bus.departure_time.slice(0, 5)}
                            {bus.arrival_time && ' → ' + bus.arrival_time.slice(0, 5)}
                        </p>
                    </li>
                ))}
            </ul>
        </section>
    );
}
