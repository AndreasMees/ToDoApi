
Käivitus command
```Text
npm.cmd start

```
## Päringud

API aadress on `http://localhost:3300/spare-parts`.

Kõigi varuosade vaatamine:

```text
http://localhost:3300/spare-parts
```

Lehekülgede kaupa pärimine (30 tulemust lehel):

```text
http://localhost:3300/spare-parts?page=2
```

Otsing nime või tootekoodi järgi:

```text
http://localhost:3300/spare-parts?name=polt
http://localhost:3300/spare-parts?sn=9745224452
```

Otsingut saab kombineerida lehekülje ja teise filtriga:

```text
http://localhost:3300/spare-parts?name=polt&page=2
http://localhost:3300/spare-parts?name=polt&sn=9745224452
```

Tulemuste sortimine hinna järgi (kõik sobivad tulemused sorditakse enne
lehekülje valimist):

```text
http://localhost:3300/spare-parts?sort=price
http://localhost:3300/spare-parts?sort=-price
```

Selle rakenduse kombineeritud otsing kasutab `name` ja `sn` päringuparameetreid;
aadressi `/spare-parts/search/...` praegune versioon ei toeta.
