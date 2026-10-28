//! Requêtes sortantes limitées à l'internet public.
//!
//! Une adresse qui vient d'un document (aperçu de lien) ou d'une action (webhook) ne doit pas
//! permettre de joindre l'ordinateur lui-même, le réseau local ou les métadonnées d'un hébergeur
//! (SSRF). Trois verrous :
//! - [`check_url`] refuse les adresses IP non publiques écrites en clair (`http://127.0.0.1/`) ;
//! - [`PublicResolver`] ne renvoie que des adresses publiques quand un nom est résolu, au moment
//!   même de la connexion (ce qui couvre aussi le « DNS rebinding ») ;
//! - [`public_client`] revérifie chaque redirection.
//!
//! Limite : derrière un proxy configuré sur le système, c'est le proxy qui résout les noms ;
//! seules les adresses IP écrites en clair sont alors contrôlées ici.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::Arc;

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::{redirect, Client, ClientBuilder, Url};
use url::Host;

/// Message d'erreur commun, visible dans l'interface.
pub const NOT_PUBLIC: &str = "adresse locale ou privée refusée";

/// Vrai si l'adresse appartient à l'internet public.
pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => is_public_v4(ip),
        IpAddr::V6(ip) => match ip.to_ipv4_mapped() {
            Some(v4) => is_public_v4(v4),
            None => is_public_v6(ip),
        },
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local() // 169.254.0.0/16, dont les métadonnées des hébergeurs
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || a == 0 // 0.0.0.0/8
        || (a == 100 && (64..128).contains(&b)) // 100.64.0.0/10, partage d'adresses (CGNAT)
        || (a == 192 && b == 0 && c == 0) // 192.0.0.0/24, réservé IETF
        || (a == 198 && (b == 18 || b == 19)) // 198.18.0.0/15, bancs d'essai
        || a >= 240) // 240.0.0.0/4, réservé
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    let first = ip.segments()[0];
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_multicast()
        || (first & 0xfe00) == 0xfc00 // fc00::/7, adresses locales uniques
        || (first & 0xffc0) == 0xfe80 // fe80::/10, lien local
        || (first == 0x2001 && ip.segments()[1] == 0x0db8) // 2001:db8::/32, documentation
        || ip.segments()[..6] == [0, 0, 0, 0, 0, 0]) // ::a.b.c.d, ancienne forme compatible IPv4
}

/// Refuse une adresse dont l'hôte est une adresse IP non publique écrite en clair.
/// Les noms d'hôte sont contrôlés à la résolution par [`PublicResolver`].
pub fn check_url(url: &Url) -> Result<(), &'static str> {
    let ip = match url.host() {
        Some(Host::Ipv4(ip)) => IpAddr::V4(ip),
        Some(Host::Ipv6(ip)) => IpAddr::V6(ip),
        Some(Host::Domain(_)) => return Ok(()),
        None => return Err(NOT_PUBLIC),
    };
    if is_public(ip) {
        Ok(())
    } else {
        Err(NOT_PUBLIC)
    }
}

/// Résolveur DNS qui ne garde que les adresses publiques.
#[derive(Debug, Default, Clone, Copy)]
pub struct PublicResolver;

impl Resolve for PublicResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let addrs: Vec<_> = tokio::net::lookup_host((host.as_str(), 0))
                .await?
                .filter(|addr| is_public(addr.ip()))
                .collect();
            if addrs.is_empty() {
                return Err(format!("{NOT_PUBLIC} : {host}").into());
            }
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

/// Client HTTP limité à l'internet public, redirections comprises (au plus `max_redirects`).
pub fn public_client(builder: ClientBuilder, max_redirects: usize) -> reqwest::Result<Client> {
    builder
        .dns_resolver(Arc::new(PublicResolver))
        .redirect(redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() > max_redirects {
                attempt.error("trop de redirections")
            } else if check_url(attempt.url()).is_err() {
                attempt.error(NOT_PUBLIC)
            } else {
                attempt.follow()
            }
        }))
        .build()
}

#[cfg(test)]
mod tests {
    use std::str::FromStr;

    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn adresses_publiques() {
        for s in ["1.1.1.1", "93.184.216.34", "2606:4700:4700::1111", "100.128.0.1"] {
            assert!(is_public(ip(s)), "{s}");
        }
    }

    #[test]
    fn adresses_locales_privees_ou_reservees() {
        for s in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "255.255.255.255",
            "224.0.0.1",
            "198.18.0.1",
            "240.0.0.1",
            "::1",
            "::",
            "fd00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:192.168.0.1",
            "2001:db8::1",
        ] {
            assert!(!is_public(ip(s)), "{s}");
        }
    }

    #[test]
    fn adresses_ip_ecrites_en_clair() {
        let refused = [
            "http://127.0.0.1:8080/",
            "http://[::1]/",
            "http://0x7f.1/",
            "http://2130706433/",
            "http://10.0.0.1/",
        ];
        for s in refused {
            assert!(check_url(&Url::parse(s).unwrap()).is_err(), "{s}");
        }
        for s in ["https://exemple.fr/", "https://1.1.1.1/", "http://localhost/"] {
            // `localhost` est un nom : il est refusé à la résolution, pas ici.
            assert!(check_url(&Url::parse(s).unwrap()).is_ok(), "{s}");
        }
    }

    #[tokio::test]
    async fn localhost_n_est_pas_resolu() {
        let result = PublicResolver.resolve(Name::from_str("localhost").unwrap()).await;
        assert!(result.is_err());
    }
}
