import { updateEntityLight, lightModel, lightUniform } from './entityLighting.js';
import * as THREE from 'three';
import { createTurretModel } from './models.js';

const iron = new THREE.MeshLambertMaterial({ color: 0x9da1a7 });
const dark = new THREE.MeshLambertMaterial({ color: 0x42464b });
const wood = new THREE.MeshLambertMaterial({ color: 0x76583a });
const keyOf = ({ x, y, z }) => `${x},${y},${z}`;

const turretModel = () => createTurretModel({ iron, dark, wood });

export class TurretRenderer {
  constructor(scene) {
    this.scene = scene;
    this.models = new Map();
  }

  sync(snapshots) {
    const present = new Set();
    for (const snapshot of snapshots ?? []) {
      const key = keyOf(snapshot);
      present.add(key);
      let entry = this.models.get(key);
      if (!entry) {
        const model = turretModel();
        model.position.set(snapshot.x + 0.5, snapshot.y + 1, snapshot.z + 0.5);
        this.scene.add(model);
        entry = { model, yaw: snapshot.yaw, targetYaw: snapshot.yaw,
          pitch: snapshot.pitch ?? 0, targetPitch: snapshot.pitch ?? 0 };
        model.userData.yawPivot.rotation.y = snapshot.yaw;
        model.userData.head.rotation.x = snapshot.pitch ?? 0;
        entry.light=lightUniform();lightModel(model,entry.light);
        this.models.set(key, entry);
      }
      entry.targetYaw = snapshot.yaw;
      entry.targetPitch = snapshot.pitch ?? 0;
    }
    for (const [key, entry] of this.models) {
      if (present.has(key)) continue;
      this.scene.remove(entry.model);
      this.models.delete(key);
    }
  }

  update(dt,world,daylight) {
    for (const entry of this.models.values()) {
      if(world&&daylight)updateEntityLight(world,entry.model.position,daylight,entry.light,dt);
      const difference = Math.atan2(Math.sin(entry.targetYaw - entry.yaw), Math.cos(entry.targetYaw - entry.yaw));
      entry.yaw += difference * Math.min(1, dt * 12);
      entry.model.userData.yawPivot.rotation.y = entry.yaw;
      entry.pitch += (entry.targetPitch - entry.pitch) * Math.min(1, dt * 12);
      entry.model.userData.head.rotation.x = entry.pitch;
    }
  }
}
