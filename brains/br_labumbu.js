//
//  Programmer Unknown's BattleGround
//  Brain: Labumbu v2
//
//  Приоритеты (после анализа всех 14 ботов):
//  1. Прыжок от летящей в нас пули (rayBetween — только реальная угроза)
//  2. Survive-mode: враг целится в нас → уходим перпендикулярно
//  3. Лечение когда есть смысл (lives < maxLives - livesPerEatenBullet)
//  4. Kill-shot: хватает пуль убить → атакуем этого врага первым
//  5. Атака слабейшего: turn вблизи (бесплатно!), move издалека
//  6. Подбор пуль через rayBetween (не идём сквозь стены)
//  7. Центр карты
//

br_labumbu = {

    name: "Labumbu",
    kind: kinds.bear,
    author: "labumbu",
    description: "v2: survive, kill-shot, rayBetween, free turn",

    thinkAboutIt: function(self, enemies, bullets, _objects, _events) {

        const max        = ground.width + ground.height;
        const center     = { x: ground.width / 2, y: ground.height / 2 };
        const maxLives   = creatureMaxLives[self.level];
        const maxBullets = creatureMaxBullets[self.level];

        // ── 1. Уклонение от летящей пули ─────────────────────────────────────
        // rayBetween гарантирует, что реагируем только на реальную угрозу
        let dangerousBullet, dangerousBulletDist = max;
        bullets.forEach(bullet => {
            if (!bullet.dangerous) return;
            const dist = distanceBetween(self, bullet);
            if (dist < dangerousBulletDist && rayBetween(self, bullet)) {
                dangerousBulletDist = dist;
                dangerousBullet = bullet;
            }
        });

        if (dangerousBullet && dangerousBulletDist < 220) {
            const bulletAngle    = Math.atan2(dangerousBullet.velocity.y, dangerousBullet.velocity.x);
            const collisionAngle = angleBetween(dangerousBullet, self);
            const diff = Math.abs(differenceBetweenAngles(bulletAngle, collisionAngle));
            if (diff < Math.PI / 20.0) {
                const sideAngle = bulletAngle + Math.PI / 2.0;
                if (self.energy >= jumpEnergyCost) {
                    return { do: actions.jump, params: { angle: sideAngle } };
                }
                return { do: actions.move, params: { angle: sideAngle } };
            }
        }

        // ── 2. Survive-mode: враг целится в нас → уходим перпендикулярно ─────
        // Проверяем: угол врага ≈ угол от врага до нас → он смотрит прямо на нас
        {
            const aimBacklash = Math.PI / 18.0;
            let threat = null, minDiff = aimBacklash;
            enemies.forEach(e => {
                if (e.bullets < 1) return;
                if (distanceBetween(self, e) > 450) return;
                const angleToUs = angleBetween(e, self);
                const diff = Math.abs(differenceBetweenAngles(e.angle, angleToUs));
                if (diff < minDiff && rayBetween(self, e)) {
                    minDiff = diff;
                    threat = e;
                }
            });
            if (threat) {
                return { do: actions.move, params: { angle: threat.angle + Math.PI / 2.0 } };
            }
        }

        // ── 3. Лечение — только когда есть реальный смысл ────────────────────
        // Условие: съеденная пуля даст хотя бы 1 HP (не переполнение)
        const canHeal = self.lives <= maxLives - livesPerEatenBullet
                     && self.bullets > 0
                     && self.energy >= eatBulletEnergyCost;
        if (canHeal) {
            return { do: actions.eat };
        }

        // ── 4. Kill-shot приоритет ────────────────────────────────────────────
        // Если хватает пуль убить конкретного врага — атакуем его первым
        if (self.bullets > 0 && self.energy > shotEnergyCost) {
            let killTarget = null, killDist = max;
            enemies.forEach(e => {
                if (e.lives <= self.bullets * bulletDamage) {
                    const dist = distanceBetween(self, e);
                    if (dist < killDist) {
                        killDist = dist;
                        killTarget = e;
                    }
                }
            });
            if (killTarget) {
                return this._attack(self, killTarget);
            }
        }

        // ── 5. Атака слабейшего врага ─────────────────────────────────────────
        if (enemies.length > 0 && self.bullets > 0 && self.energy > shotEnergyCost) {
            let target = null, minLives = Infinity;
            enemies.forEach(e => {
                if (e.lives < minLives) {
                    minLives = e.lives;
                    target = e;
                }
            });
            if (target) {
                return this._attack(self, target);
            }
        }

        // ── 6. Подбор пуль через rayBetween ──────────────────────────────────
        // Берём только видимую пулю, до которой мы ближе любого врага
        if (self.bullets < maxBullets) {
            let safeBullet = null, safeDist = max;
            bullets.forEach(bullet => {
                if (bullet.dangerous) return;
                const dist = distanceBetween(self, bullet);
                if (!rayBetween(self, bullet)) return;
                let enemyIsCloser = false;
                enemies.forEach(e => {
                    if (distanceBetween(e, bullet) < dist) enemyIsCloser = true;
                });
                if (!enemyIsCloser && dist < safeDist) {
                    safeDist = dist;
                    safeBullet = bullet;
                }
            });
            if (safeBullet) {
                return { do: actions.move, params: { angle: angleBetween(self, safeBullet) } };
            }
        }

        // ── 7. Центр карты ─────────────────────────────────────────────────────
        const wh = ground.width / 6, hh = ground.height / 6;
        const farFromCenter =
            self.position.x < center.x - wh || self.position.x > center.x + wh ||
            self.position.y < center.y - hh || self.position.y > center.y + hh;
        if (farFromCenter) {
            return { do: actions.move, params: { angle: angleBetweenPoints(self.position, center) } };
        }

        return { do: actions.none };
    },

    // ── Вспомогательная: атака конкретной цели ────────────────────────────────
    // Близко (< 280): turn — бесплатно, без энергии, точный прицел
    // Далеко: move к цели
    // Нет видимости: move чтобы обойти препятствие
    _attack: function(self, target) {
        const dirAngle    = angleBetween(self, target);
        const dist        = distanceBetween(self, target);
        const angleDiff   = Math.abs(differenceBetweenAngles(self.angle, dirAngle));
        const aimBacklash = Math.PI / 40.0;

        if (!rayBetween(self, target)) {
            return { do: actions.move, params: { angle: dirAngle } };
        }

        if (angleDiff < aimBacklash) {
            return { do: actions.shoot };
        }

        if (dist < 280) {
            // turn не тратит энергию — используем когда близко
            return { do: actions.turn, params: { angle: dirAngle } };
        }

        return { do: actions.move, params: { angle: dirAngle } };
    }

};
