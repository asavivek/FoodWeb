import { useEffect, useRef, useState } from 'react';
import { MapPin, Navigation, AlertCircle } from 'lucide-react';

export function DeliveryTrackingMap({ restaurant, deliveryAddress, riderLocation, orderStatus }) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  const mapRef = useRef(null);
  const [mapReady, setMapReady] = useState(false);

  const restCoords = restaurant?.location?.coordinates
    ? { lat: restaurant.location.coordinates[1], lng: restaurant.location.coordinates[0] }
    : null;
  const custCoords =
    deliveryAddress?.coordinates?.lat && deliveryAddress?.coordinates?.lng
      ? { lat: deliveryAddress.coordinates.lat, lng: deliveryAddress.coordinates.lng }
      : null;

  useEffect(() => {
    if (!apiKey || !mapRef.current) return;

    const initMap = () => {
      if (!window.google?.maps || !mapRef.current) return;
      const center = riderLocation?.lat
        ? { lat: riderLocation.lat, lng: riderLocation.lng }
        : restCoords || custCoords || { lat: 12.9716, lng: 77.5946 };

      const map = new window.google.maps.Map(mapRef.current, {
        center,
        zoom: 13,
      });

      if (restCoords) {
        new window.google.maps.Marker({
          position: restCoords,
          map,
          title: restaurant?.restaurantName || 'Restaurant',
          label: 'R',
        });
      }
      if (custCoords) {
        new window.google.maps.Marker({
          position: custCoords,
          map,
          title: 'Delivery Address',
          label: 'C',
        });
      }
      if (riderLocation?.lat && riderLocation?.lng) {
        new window.google.maps.Marker({
          position: { lat: riderLocation.lat, lng: riderLocation.lng },
          map,
          title: 'Delivery Partner',
          label: 'D',
        });
      }
      setMapReady(true);
    };

    if (window.google?.maps) {
      initMap();
      return;
    }

    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}`;
    script.async = true;
    script.onload = initMap;
    document.head.appendChild(script);
  }, [apiKey, riderLocation?.lat, riderLocation?.lng]);

  if (!apiKey) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-canvas p-5">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <div className="space-y-2 text-sm">
            <p className="font-bold text-charcoal">Google Maps Live Map Integration</p>
            <p className="text-xs text-stone-600">
              Set <code className="rounded bg-stone-200 px-1 py-0.5">VITE_GOOGLE_MAPS_API_KEY</code> in{' '}
              <code className="rounded bg-stone-200 px-1 py-0.5">client/.env</code> to enable interactive Google Maps pins and ETA routing.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded-xl bg-white p-3 border border-stone-200">
                <span className="font-bold text-primary flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" /> Pickup
                </span>
                <p className="mt-1 text-stone-600">{restaurant?.restaurantName}</p>
              </div>
              <div className="rounded-xl bg-white p-3 border border-stone-200">
                <span className="font-bold text-charcoal flex items-center gap-1">
                  <Navigation className="h-3.5 w-3.5" /> Delivery Rider
                </span>
                <p className="mt-1 text-stone-600">
                  {riderLocation?.lat
                    ? `GPS: ${riderLocation.lat.toFixed(4)}, ${riderLocation.lng.toFixed(4)}`
                    : ['PICKED_UP', 'OUT_FOR_DELIVERY'].includes(orderStatus)
                    ? 'Awaiting rider GPS ping'
                    : 'Shared once order is picked up'}
                </p>
              </div>
              <div className="rounded-xl bg-white p-3 border border-stone-200">
                <span className="font-bold text-success flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" /> Dropoff
                </span>
                <p className="mt-1 text-stone-600">{deliveryAddress?.addressLine}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-stone-200">
      <div ref={mapRef} className="h-64 w-full bg-stone-100" />
      {!mapReady && (
        <p className="p-2 text-center text-xs text-stone-500">Loading Google Map...</p>
      )}
    </div>
  );
}
