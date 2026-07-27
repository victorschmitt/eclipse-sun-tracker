import { useRef, useEffect, useState, useMemo } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import * as SunCalc from "suncalc";

const ECLIPSE_DATE = new Date("2026-08-12T20:20:00+02:00");

function cardinalFromAzimuth(az) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round((((az % 360) + 360) % 360) / 45) % 8];
}

function shortestAngleDelta(fromDeg, toDeg) {
  return ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
}

/**
 * Comme DeviceOrientationControls, mais priorise deviceorientationabsolute
 * (Chrome Android : deviceorientation est souvent relatif au démarrage → Δaz ~ azimut soleil).
 */
function AbsoluteDeviceOrientationControls({ onSource }) {
  const { camera } = useThree();
  const deviceOri = useRef({ alpha: 0, beta: 0, gamma: 0 });
  const screenOri = useRef(0);
  const sourceRef = useRef(null);
  const onSourceRef = useRef(onSource);
  onSourceRef.current = onSource;

  const zee = useMemo(() => new THREE.Vector3(0, 0, 1), []);
  const euler = useMemo(() => new THREE.Euler(), []);
  const q0 = useMemo(() => new THREE.Quaternion(), []);
  const q1 = useMemo(
    () => new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)),
    [],
  );

  useEffect(() => {
    camera.rotation.reorder("YXZ");
    screenOri.current = window.orientation || 0;

    const onScreen = () => {
      screenOri.current = window.orientation || 0;
    };
    const onOrient = (e) => {
      deviceOri.current = e;
      if (sourceRef.current !== e.type) {
        sourceRef.current = e.type;
        onSourceRef.current?.(e.type, e.absolute);
      }
    };

    window.addEventListener("orientationchange", onScreen);
    // Absolu d'abord (Pixel / Chrome), sinon fallback relatif
    if ("ondeviceorientationabsolute" in window) {
      window.addEventListener("deviceorientationabsolute", onOrient);
    } else {
      window.addEventListener("deviceorientation", onOrient);
    }

    return () => {
      window.removeEventListener("orientationchange", onScreen);
      window.removeEventListener("deviceorientationabsolute", onOrient);
      window.removeEventListener("deviceorientation", onOrient);
    };
  }, [camera]);

  useFrame(() => {
    const device = deviceOri.current;
    if (device.alpha == null) return;

    const alpha = THREE.MathUtils.degToRad(device.alpha);
    const beta = THREE.MathUtils.degToRad(device.beta || 0);
    const gamma = THREE.MathUtils.degToRad(device.gamma || 0);
    const orient = THREE.MathUtils.degToRad(screenOri.current || 0);

    euler.set(beta, alpha, -gamma, "YXZ");
    camera.quaternion.setFromEuler(euler);
    camera.quaternion.multiply(q1);
    camera.quaternion.multiply(q0.setFromAxisAngle(zee, -orient));
  });

  return null;
}

/** Valeur locale pour <input type="datetime-local"> */
function toLocalInputValue(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function computeSunAt(date, latitude, longitude, accuracy) {
  const sunPos = SunCalc.getPosition(date, latitude, longitude);
  const altitudeRad = (sunPos.altitude * Math.PI) / 180;
  const azimuthRad = (sunPos.azimuth * Math.PI) / 180;

  const distance = 20;
  const y = distance * Math.sin(altitudeRad);
  const r = distance * Math.cos(altitudeRad);
  const x = r * Math.sin(azimuthRad);
  const z = -r * Math.cos(azimuthRad);

  return {
    sunPosition: new THREE.Vector3(x, y, z),
    debug: {
      dateLocal: date.toLocaleString("fr-FR", { timeZone: "Europe/Paris" }),
      dateIso: date.toISOString(),
      latitude,
      longitude,
      accuracy,
      azimuth: sunPos.azimuth,
      altitude: sunPos.altitude,
      xyz: { x, y, z },
    },
  };
}

// Composant du Soleil
function SunTracker({ arrowRef, sunPosition, onCameraHeading }) {
  const tempV = new THREE.Vector3();
  const lookDir = new THREE.Vector3();

  useFrame(({ camera }) => {
    if (!arrowRef.current || !sunPosition) return;

    // Heading caméra : direction regardée projetée sur le sol (0=N, 90=E)
    camera.getWorldDirection(lookDir);
    const heading =
      ((Math.atan2(lookDir.x, -lookDir.z) * 180) / Math.PI + 360) % 360;
    onCameraHeading?.(heading);

    tempV.copy(sunPosition);
    tempV.project(camera);

    const isVisible =
      tempV.z < 1 && Math.abs(tempV.x) < 1 && Math.abs(tempV.y) < 1;

    if (isVisible) {
      arrowRef.current.style.display = "none";
    } else {
      arrowRef.current.style.display = "block";
      let dirX = tempV.x;
      let dirY = -tempV.y;
      if (tempV.z > 1) {
        dirX = -dirX;
        dirY = -dirY;
      }

      const angle = Math.atan2(dirY, dirX);
      const rotationDeg = angle * (180 / Math.PI);

      const max = Math.max(Math.abs(dirX), Math.abs(dirY));
      const edgeX = (dirX / max) * 45 + 50;
      const edgeY = (dirY / max) * 45 + 50;

      arrowRef.current.style.left = `${edgeX}%`;
      arrowRef.current.style.top = `${edgeY}%`;
      arrowRef.current.style.transform = `translate(-50%, -50%) rotate(${rotationDeg}deg)`;
    }
  });

  // On utilise maintenant la vraie position !
  return (
    <mesh position={sunPosition}>
      <sphereGeometry args={[2, 32, 32]} />
      <meshStandardMaterial
        color="#FFD700"
        emissive="#FFA500"
        emissiveIntensity={0.8}
      />
    </mesh>
  );
}

export default function App() {
  const videoRef = useRef(null);
  const arrowRef = useRef(null);
  const headingRef = useRef(0);
  const [error, setError] = useState(null);
  const [arStarted, setArStarted] = useState(false);

  const [sunPosition, setSunPosition] = useState(null);
  const [loadingGps, setLoadingGps] = useState(false);
  const [debug, setDebug] = useState(null);
  const [deviceOri, setDeviceOri] = useState(null);
  const [cameraHeading, setCameraHeading] = useState(null);
  const [coords, setCoords] = useState(null);
  const [dateInput, setDateInput] = useState(() =>
    toLocalInputValue(new Date()),
  );
  const [oriSource, setOriSource] = useState(null);
  const [showDebug, setShowDebug] = useState(true);

  // Initialisation Caméra (inchangé)
  useEffect(() => {
    async function startCamera() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (videoRef.current) videoRef.current.srcObject = stream;
      } catch (err) {
        setError("Impossible d'accéder à la caméra.");
      }
    }
    startCamera();
    return () => {
      if (videoRef.current && videoRef.current.srcObject) {
        videoRef.current.srcObject.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  // Debug : mêmes events que la caméra (absolu préféré)
  useEffect(() => {
    if (!arStarted) return;

    let last = 0;
    const onOri = (e) => {
      const now = performance.now();
      if (now - last < 200) return;
      last = now;
      setDeviceOri({
        alpha: e.alpha,
        beta: e.beta,
        gamma: e.gamma,
        absolute: e.absolute,
        type: e.type,
      });
    };

    if ("ondeviceorientationabsolute" in window) {
      window.addEventListener("deviceorientationabsolute", onOri);
      return () =>
        window.removeEventListener("deviceorientationabsolute", onOri);
    }
    window.addEventListener("deviceorientation", onOri);
    return () => window.removeEventListener("deviceorientation", onOri);
  }, [arStarted]);

  const applyDate = (date, gps = coords) => {
    if (!gps) return;
    const { sunPosition: pos, debug: dbg } = computeSunAt(
      date,
      gps.latitude,
      gps.longitude,
      gps.accuracy,
    );
    setDateInput(toLocalInputValue(date));
    setSunPosition(pos);
    setDebug(dbg);
  };

  const startExperience = () => {
    setLoadingGps(true);

    if (!navigator.geolocation) {
      setError("La géolocalisation n'est pas supportée par votre navigateur.");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        const gps = { latitude, longitude, accuracy };
        setCoords(gps);

        applyDate(new Date(dateInput), gps);
        setLoadingGps(false);
        setArStarted(true);
      },
      () => {
        setError(
          "Impossible d'obtenir la position GPS. Vérifiez vos permissions.",
        );
        setLoadingGps(false);
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const onCameraHeading = (heading) => {
    if (Math.abs(heading - headingRef.current) < 1) return;
    headingRef.current = heading;
    setCameraHeading(heading);
  };

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        position: "relative",
        overflow: "hidden",
        backgroundColor: "black",
      }}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          zIndex: 1,
        }}
      />

      {error && (
        <div
          style={{
            position: "absolute",
            zIndex: 10,
            color: "red",
            background: "white",
            padding: "10px",
          }}
        >
          {error}
        </div>
      )}

      {!arStarted && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            zIndex: 10,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            gap: 16,
            background: "rgba(0,0,0,0.5)",
          }}
        >
          <label
            style={{
              color: "white",
              display: "flex",
              flexDirection: "column",
              gap: 8,
              fontSize: 14,
            }}
          >
            Date / heure (heure locale)
            <input
              type="datetime-local"
              value={dateInput}
              onChange={(e) => setDateInput(e.target.value)}
              style={{ padding: 10, fontSize: 16, borderRadius: 6 }}
            />
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={() => setDateInput(toLocalInputValue(new Date()))}
              style={{
                padding: "8px 12px",
                borderRadius: 6,
                cursor: "pointer",
              }}
            >
              Maintenant
            </button>
            <button
              type="button"
              onClick={() => setDateInput(toLocalInputValue(ECLIPSE_DATE))}
              style={{
                padding: "8px 12px",
                borderRadius: 6,
                cursor: "pointer",
              }}
            >
              Éclipse 12/08 20:20
            </button>
          </div>
          <button
            onClick={startExperience}
            disabled={loadingGps}
            style={{
              padding: "15px 30px",
              fontSize: "18px",
              borderRadius: "8px",
              cursor: "pointer",
            }}
          >
            {loadingGps ? "Recherche GPS..." : "Démarrer l'AR"}
          </button>
        </div>
      )}

      <div
        ref={arrowRef}
        style={{
          display: "none",
          position: "absolute",
          zIndex: 10,
          fontSize: "40px",
          color: "red",
          textShadow: "0 0 5px white",
        }}
      >
        ➔
      </div>

      {arStarted && (
        <button
          type="button"
          onClick={() => setShowDebug((v) => !v)}
          style={{
            position: "absolute",
            top: 8,
            right: 8,
            zIndex: 21,
            padding: "8px 12px",
            borderRadius: 6,
            border: "none",
            background: "rgba(0,0,0,0.75)",
            color: "white",
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          {showDebug ? "Cacher debug" : "Debug"}
        </button>
      )}

      {showDebug && debug && (
        <div
          style={{
            position: "absolute",
            top: 8,
            left: 8,
            zIndex: 20,
            maxWidth: "92vw",
            padding: "8px 10px",
            background: "rgba(0,0,0,0.75)",
            color: "#0f0",
            fontFamily: "ui-monospace, monospace",
            fontSize: 11,
            lineHeight: 1.45,
            borderRadius: 6,
            pointerEvents: "none",
            whiteSpace: "pre-wrap",
          }}
        >
          {[
            `date  ${debug.dateLocal}`,
            `utc   ${debug.dateIso}`,
            `gps   ${debug.latitude.toFixed(5)}, ${debug.longitude.toFixed(5)} (±${Math.round(debug.accuracy)}m)`,
            `sun   az ${debug.azimuth.toFixed(1)}° ${cardinalFromAzimuth(debug.azimuth)} | alt ${debug.altitude.toFixed(1)}°`,
            `xyz   ${debug.xyz.x.toFixed(1)}, ${debug.xyz.y.toFixed(1)}, ${debug.xyz.z.toFixed(1)}`,
            cameraHeading != null
              ? `look  ${cameraHeading.toFixed(1)}° ${cardinalFromAzimuth(cameraHeading)}`
              : `look  …`,
            deviceOri
              ? `dev   α ${deviceOri.alpha?.toFixed(1)} β ${deviceOri.beta?.toFixed(1)} γ ${deviceOri.gamma?.toFixed(1)} abs=${String(deviceOri.absolute)} (${deviceOri.type})`
              : `dev   …`,
            oriSource ? `cam   source=${oriSource}` : null,
            cameraHeading != null
              ? `Δaz   ${shortestAngleDelta(cameraHeading, debug.azimuth).toFixed(1)}° (soleil − regard)`
              : null,
          ]
            .filter(Boolean)
            .join("\n")}
        </div>
      )}

      {arStarted && (
        <div
          style={{
            position: "absolute",
            bottom: 16,
            left: 8,
            right: 8,
            zIndex: 20,
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            alignItems: "center",
            padding: 10,
            background: "rgba(0,0,0,0.75)",
            borderRadius: 8,
          }}
        >
          <input
            type="datetime-local"
            value={dateInput}
            onChange={(e) => {
              setDateInput(e.target.value);
              if (e.target.value) applyDate(new Date(e.target.value));
            }}
            style={{
              flex: "1 1 180px",
              padding: 8,
              fontSize: 14,
              borderRadius: 6,
              border: "none",
            }}
          />
          <button
            type="button"
            onClick={() => applyDate(new Date())}
            style={{ padding: "8px 12px", borderRadius: 6, cursor: "pointer" }}
          >
            Maintenant
          </button>
          <button
            type="button"
            onClick={() => applyDate(ECLIPSE_DATE)}
            style={{ padding: "8px 12px", borderRadius: 6, cursor: "pointer" }}
          >
            Éclipse
          </button>
        </div>
      )}

      {/* LA SCÈNE 3D */}
      {arStarted && sunPosition && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            zIndex: 2,
          }}
        >
          <Canvas camera={{ position: [0, 0, 0], fov: 75 }}>
            <ambientLight intensity={0.5} />
            <SunTracker
              arrowRef={arrowRef}
              sunPosition={sunPosition}
              onCameraHeading={onCameraHeading}
            />
            <AbsoluteDeviceOrientationControls
              onSource={(type, absolute) =>
                setOriSource(`${type} abs=${String(absolute)}`)
              }
            />
          </Canvas>
        </div>
      )}
    </div>
  );
}
